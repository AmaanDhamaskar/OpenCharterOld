// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_pages.hh"

#include <qpdf/QPDFPageDocumentHelper.hh>

#include <algorithm>

namespace opencharter::signing {
namespace {

constexpr std::size_t max_depth = 32;
constexpr std::size_t max_nodes = 1024;
constexpr std::size_t max_pages = 128;
constexpr std::size_t max_value_work = 100'000;
constexpr std::int64_t units = 1'000'000;
constexpr std::int64_t max_points = 32'768;

struct Rejected {};

void require(bool valid)
{
    if (!valid) {
        throw Rejected{};
    }
}

using Fields = std::map<std::string, QPDFObjectHandle>;

std::optional<QPDFObjectHandle> field(Fields const& fields, char const* key)
{
    auto found = fields.find(key);
    if (found == fields.end()) {
        return std::nullopt;
    }
    return found->second;
}

bool name_is(QPDFObjectHandle const& value, char const* name)
{
    return value.getObjGen() == QPDFObjGen() && value.isName() && value.getName() == name;
}

long long direct_integer(QPDFObjectHandle const& value)
{
    require(value.getObjGen() == QPDFObjGen() && value.isInteger());
    return value.getIntValue();
}

std::int64_t coordinate(QPDFObjectHandle const& value)
{
    // T61 box entries are direct. T158 already proved the exact native type
    // and integer value or real spelling against the serialized token.
    require(value.getObjGen() == QPDFObjGen());
    if (value.isInteger()) {
        auto integer = value.getIntValue();
        require(-max_points <= integer && integer <= max_points);
        return integer * units;
    }

    require(value.isReal());
    auto spelling = value.getRealValue();
    std::string_view token(spelling);
    require(!token.empty() && token.size() <= 64);
    bool negative = token.front() == '-';
    if (negative || token.front() == '+') {
        token.remove_prefix(1);
    }

    std::int64_t whole = 0;
    std::int64_t fraction = 0;
    std::int64_t place = units / 10;
    bool after_point = false;
    bool saw_digit = false;
    for (char byte : token) {
        if (byte == '.') {
            require(!after_point);
            after_point = true;
            continue;
        }
        require('0' <= byte && byte <= '9');
        auto digit = byte - '0';
        saw_digit = true;
        if (!after_point) {
            whole = 10 * whole + digit;
            require(whole <= max_points);
        } else {
            // A nonzero digit after the sixth fractional place is inexact.
            require(place != 0 || digit == 0);
            fraction += place * digit;
            place /= 10;
        }
    }
    auto magnitude = whole * units + fraction;
    require(after_point && saw_digit && magnitude <= max_points * units);
    return negative ? -magnitude : magnitude;
}

void check_box(FrameBox const& box)
{
    require(box[0] < box[2] && box[1] < box[3]);
}

FrameBox read_box(QPDFObjectHandle const& array)
{
    require(array.isArray() && array.getArrayNItems() == 4);
    FrameBox box{};
    for (int i = 0; i < 4; ++i) {
        box[i] = coordinate(array.getArrayItem(i));
    }
    check_box(box);
    return box;
}

int read_rotation(QPDFObjectHandle const& value)
{
    require(value.isInteger());
    auto angle = value.getIntValue();
    require(-3600 <= angle && angle <= 3600 && angle % 90 == 0);
    return static_cast<int>((angle % 360 + 360) % 360);
}

template <typename Value>
struct Declaration
{
    QPDFObjectHandle object;
    Value value;
};

struct Inherited
{
    std::optional<Declaration<FrameBox>> media;
    std::optional<Declaration<FrameBox>> crop;
    std::optional<Declaration<int>> rotation;
    std::optional<QPDFObjectHandle> resources;
};

void compare_geometry(FramePage const& expected, int number, Inherited const& inherited)
{
    require(inherited.media.has_value());
    auto const& media = inherited.media->value;
    auto const& crop = inherited.crop ? inherited.crop->value : media;
    FrameBox visible{
        std::max(media[0], crop[0]), std::max(media[1], crop[1]),
        std::min(media[2], crop[2]), std::min(media[3], crop[3]),
    };
    check_box(visible);
    auto width = (visible[2] - visible[0] + units / 2 - 1) / (units / 2);
    auto height = (visible[3] - visible[1] + units / 2 - 1) / (units / 2);
    auto rotation = inherited.rotation ? inherited.rotation->value : 0;
    if (rotation == 90 || rotation == 270) {
        std::swap(width, height);
    }
    // T164 already enforces document/set and surface budgets. Every measured
    // dimension must equal the independently bounded frame value exactly.
    require(expected.object == number && expected.media == media && expected.crop == crop &&
            expected.visible == visible && expected.rotation == rotation &&
            expected.pixel_width == width && expected.pixel_height == height);
}

enum class Role { unclaimed, catalog, info, tree, box, rotation, resources, contents };

class Walk
{
  public:
    Walk(
        QPDF& pdf, NativeFrame const& frame, std::function<void()> const& checkpoint,
        std::vector<OriginalPageNode>& nodes, std::vector<OriginalPage>& pages):
        pdf_(pdf), frame_(frame), checkpoint_(checkpoint), nodes_(nodes), pages_(pages),
        roles_(frame.facts().objects.size() + 1, Role::unclaimed)
    {
    }

    void read()
    {
        checkpoint_();
        auto const& expected = frame_.facts();
        require(!expected.pages.empty() && expected.pages.size() <= max_pages);
        pages_.reserve(expected.pages.size());

        if (auto info = frame_.projection().layout().info) {
            roles_.at(*info) = Role::info;
        }
        catalog_ = pdf_.getRoot();
        require(claim(catalog_, Role::catalog, true) == expected.root && catalog_.isDictionary());
        require(frame_.projection().values().at(expected.root - 1).keys.size() == 2);
        catalog_fields_ = catalog_.getDictAsMap();
        require(catalog_fields_.size() == 2 && name_is(catalog_fields_.at("/Type"), "/Catalog"));
        visit(catalog_fields_.at("/Pages"), nullptr, {}, 1);
        require(pages_.size() == expected.pages.size());

        // T158 already proved all direct values and references against this
        // projection. Follow only serialized children, never reference edges.
        auto const& values = frame_.projection().values();
        for (std::size_t i = 0; i < values.size(); ++i) {
            bool tree = roles_[i + 1] == Role::tree;
            scan(values[i], tree, tree || roles_[i + 1] == Role::catalog);
        }
        checkpoint_();
    }

    void check_helpers()
    {
        checkpoint_();
        auto helpers = QPDFPageDocumentHelper(pdf_).getAllPages();
        checkpoint_();
        auto const& expected = frame_.facts().pages;
        require(helpers.size() == pages_.size());
        for (std::size_t i = 0; i < helpers.size(); ++i) {
            checkpoint_();
            auto& helper = helpers[i];
            auto const& original = pages_[i];
            require(helper.getObjectHandle().isSameObjectAs(nodes_[original.node].object));

            auto media = helper.getMediaBox(false);
            auto crop = helper.getCropBox(false, false);
            require(media.isSameObjectAs(original.media) && read_box(media) == expected[i].media);
            require(crop.isSameObjectAs(original.crop.value_or(original.media)) &&
                    read_box(crop) == expected[i].crop);
            auto rotate = helper.getAttribute("/Rotate", false);
            if (original.rotation) {
                require(rotate.isSameObjectAs(*original.rotation) && read_rotation(rotate) == expected[i].rotation);
            } else {
                require(rotate.isDirectNull() && expected[i].rotation == 0);
            }

            checkpoint_();
        }
        check_fields(catalog_, catalog_fields_);
        for (auto const& node : nodes_) {
            checkpoint_();
            check_fields(node.object, node.fields);
        }
        checkpoint_();
    }

  private:
    int claim(QPDFObjectHandle const& value, Role role, bool indirect = false)
    {
        checkpoint_();
        auto id = value.getObjGen();
        auto number = id.getObj();
        if (id == QPDFObjGen()) {
            require(!indirect);
            return 0;
        }
        require(id.getGen() == 0 && number > 0 && static_cast<std::size_t>(number) < roles_.size() &&
                value.getOwningQPDF() == &pdf_ && value.isSameObjectAs(pdf_.getObject(id)));
        auto& prior = roles_[number];
        require(prior == Role::unclaimed || (prior == role && role != Role::tree));
        prior = role;
        return number;
    }

    void visit(QPDFObjectHandle const& node, QPDFObjectHandle const* parent, Inherited inherited, std::size_t depth)
    {
        require(depth <= max_depth && nodes_.size() < max_nodes);
        int number = claim(node, Role::tree, true);
        require(node.isDictionary() && frame_.projection().values().at(number - 1).keys.size() <= 8);
        auto fields = node.getDictAsMap();
        auto const& type = fields.at("/Type");
        bool branch = name_is(type, "/Pages");
        require(branch || name_is(type, "/Page"));
        auto original_parent = field(fields, "/Parent");
        if (parent) {
            require(original_parent && original_parent->isSameObjectAs(*parent) &&
                    original_parent->getObjGen() == parent->getObjGen());
        } else {
            require(branch && !original_parent);
        }
        for (auto const& entry : fields) {
            std::string_view key(entry.first);
            require(key == "/Type" || key == "/Parent" || key == "/MediaBox" || key == "/CropBox" ||
                    key == "/Rotate" || key == "/Resources" ||
                    (branch ? (key == "/Count" || key == "/Kids") : (key == "/Contents" || key == "/UserUnit")));
        }

        declarations(fields, inherited);
        auto index = nodes_.size();
        if (!branch) {
            auto unit = field(fields, "/UserUnit");
            require(!unit || direct_integer(*unit) == 1);
            if (auto contents = field(fields, "/Contents")) {
                claim(*contents, Role::contents);
                require(contents->isArray() || (contents->isIndirect() && contents->isStream()));
            }
            auto const& expected = frame_.facts().pages;
            require(pages_.size() < expected.size());
            compare_geometry(expected[pages_.size()], number, inherited);
            pages_.push_back({
                index, inherited.media->object,
                inherited.crop ? std::optional(inherited.crop->object) : std::nullopt,
                inherited.rotation ? std::optional(inherited.rotation->object) : std::nullopt,
                inherited.resources,
            });
            nodes_.push_back({node, std::move(fields)});
            return;
        }

        auto count = direct_integer(fields.at("/Count"));
        auto kids = fields.at("/Kids");
        require(kids.getObjGen() == QPDFObjGen() && kids.isArray());
        auto width = kids.getArrayNItems();
        auto before = pages_.size();
        require(depth < max_depth && width > 0 && width <= count &&
                static_cast<std::size_t>(width) <= max_nodes - nodes_.size() - 1 &&
                count <= static_cast<long long>(frame_.facts().pages.size() - before));
        nodes_.push_back({node, std::move(fields)});
        for (int i = 0; i < width; ++i) {
            visit(kids.getArrayItem(i), &node, inherited, depth + 1);
        }
        require(pages_.size() - before == static_cast<std::size_t>(count));
    }

    void declarations(Fields const& fields, Inherited& inherited)
    {
        if (auto media = field(fields, "/MediaBox")) {
            claim(*media, Role::box);
            inherited.media = Declaration<FrameBox>{*media, read_box(*media)};
        }
        if (auto crop = field(fields, "/CropBox")) {
            claim(*crop, Role::box);
            inherited.crop = Declaration<FrameBox>{*crop, read_box(*crop)};
        }
        if (auto rotate = field(fields, "/Rotate")) {
            claim(*rotate, Role::rotation);
            inherited.rotation = Declaration<int>{*rotate, read_rotation(*rotate)};
        }
        if (auto resources = field(fields, "/Resources")) {
            claim(*resources, Role::resources);
            require(resources->isDictionary());
            inherited.resources = resources;
        }
    }

    void scan(ProjectedValue const& value, bool own_node = false, bool tree_links = false)
    {
        checkpoint_();
        require(scan_work_ > 0);
        --scan_work_;
        if (value.tag == ProjectionTag::reference) {
            require(roles_.at(value.identity >> 16) != Role::tree);
        }
        for (std::size_t i = 0; i < value.children.size(); ++i) {
            auto const& child = value.children[i];
            if (value.tag == ProjectionTag::dictionary) {
                auto const& key = value.keys[i];
                if (key == "Type" && child.tag == ProjectionTag::name &&
                    (child.octets == "Page" || child.octets == "Pages")) {
                    require(own_node);
                }
                // These exact root/parent/kids links were already walked.
                if (tree_links && (own_node ? (key == "Parent" || key == "Kids") : key == "Pages")) {
                    continue;
                }
            }
            scan(child);
        }
    }

    void check_fields(QPDFObjectHandle const& object, Fields const& original)
    {
        require(object.isDictionary());
        auto fields = object.getDictAsMap();
        require(fields.size() == original.size());
        for (auto const& [name, value] : original) {
            require(value.isSameObjectAs(fields.at(name)));
        }
    }

    QPDF& pdf_;
    NativeFrame const& frame_;
    std::function<void()> const& checkpoint_;
    std::vector<OriginalPageNode>& nodes_;
    std::vector<OriginalPage>& pages_;
    std::vector<Role> roles_;
    std::size_t scan_work_ = max_value_work;
    QPDFObjectHandle catalog_;
    Fields catalog_fields_;
};

} // namespace

std::unique_ptr<NativePages> NativePages::check(
    std::unique_ptr<NativeFrame> frame, NativeLayout::Cancelled const& cancelled) noexcept
{
    try {
        require(frame && !cancelled());
        auto result = std::unique_ptr<NativePages>(new NativePages(std::move(frame)));
        auto const& projection = result->frame().projection();
        auto& native = *projection.native_;
        std::function<void()> checkpoint = [&] { native.check_clean(cancelled); };
        Walk walk(native.pdf_, result->frame(), checkpoint, result->nodes_, result->pages_);
        walk.read();
        walk.check_helpers();

        // Compare the entire bounded tree again, including values reachable
        // from the saved declarations. Do this before releasing any handles
        // for resource or content agreement.
        native.compare(projection.layout(), cancelled);
        projection.verify_values(max_value_work, cancelled);
        checkpoint();
        return result;
    } catch (...) {
        return nullptr;
    }
}

} // namespace opencharter::signing
