// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_resources.hh"

#include <algorithm>
#include <initializer_list>

namespace opencharter::signing {
namespace {

constexpr std::size_t max_work = 32'768;
constexpr std::size_t max_entries = 4096;
constexpr std::size_t max_side = 4096;
constexpr std::size_t max_samples = 16 * 1024 * 1024;

struct Rejected {};

void require(bool valid)
{
    if (!valid) {
        throw Rejected{};
    }
}

struct ByteLess
{
    bool operator()(std::string_view a, std::string_view b) const
    {
        return std::lexicographical_compare(a.begin(), a.end(), b.begin(), b.end(),
            [](unsigned char x, unsigned char y) { return x < y; });
    }
};

using Fields = std::map<std::string, QPDFObjectHandle>;

enum class Role
{
    unclaimed, catalog, page, info, box, rotation, string, trapped,
    resource, fonts, images, font, image, proc_set, contents, content_stream,
};

struct Claim
{
    int number;
    bool fresh;
};

struct Font
{
    int object;
    BaseFont base;
};

template <typename T>
using Bindings = std::map<std::string, T, ByteLess>;

template <typename T>
using SharedBindings = std::shared_ptr<Bindings<T> const>;

struct Resources
{
    SharedBindings<Font> fonts;
    SharedBindings<int> images;
};

void debit(std::size_t& remaining, std::size_t amount)
{
    require(amount <= remaining);
    remaining -= amount;
}

bool allowed(std::string_view value, std::initializer_list<std::string_view> choices)
{
    return std::find(choices.begin(), choices.end(), value) != choices.end();
}

bool named(QPDFObjectHandle const& value, std::initializer_list<std::string_view> names)
{
    return value.getObjGen() == QPDFObjGen() && value.isName() && allowed(value.getName(), names);
}

long long integer(QPDFObjectHandle const& value)
{
    require(value.getObjGen() == QPDFObjGen() && value.isInteger());
    return value.getIntValue();
}

class Walk
{
  public:
    Walk(
        QPDF& pdf, NativePages const& pages, FrameBudget const& entering,
        std::function<void()> const& checkpoint, std::map<int, OriginalImage>& images):
        pdf_(pdf), pages_(pages), projection_(pages.frame().projection()), facts_(pages.frame().facts()),
        checkpoint_(checkpoint), images_(images), resource_set_(entering),
        resource_work_(std::min(max_work, entering.resource_work))
    {
    }

    FrameBudget read()
    {
        checkpoint_();
        spend_resource_work(facts_.objects.size());
        roles_.resize(facts_.objects.size() + 1);
        declared_at_.resize(roles_.size());
        claim(pdf_.getRoot(), Role::catalog, true);
        debit(structural_work_, 2); // Catalog Type and Pages were proved by T165.
        if (auto info = projection_.layout().info) {
            read_info(pdf_.getObject(*info, 0));
        }

        // T165 saved the exact declarations and proved that qpdf's page
        // helpers left those handles and the checked T158 projection intact.
        // Process all declarations before comparing any effective page maps.
        for (auto const& node : pages_.nodes()) {
            checkpoint_();
            read_node(node);
        }

        require(pages_.pages().size() == facts_.pages.size());
        for (std::size_t i = 0; i < pages_.pages().size(); ++i) {
            checkpoint_();
            compare_page(pages_.pages()[i], facts_.pages[i]);
        }
        for (auto const& object : projection_.layout().objects) {
            checkpoint_();
            auto role = roles_.at(object.number);
            if (object.payload) {
                require(role == Role::image || role == Role::content_stream);
            } else if (role == Role::unclaimed) {
                detached(projection_.values().at(object.number - 1));
            }
        }
        auto remaining = facts_.remaining;
        require(resource_set_.image_pixels == remaining.image_pixels &&
                resource_set_.mapped_pixels == remaining.mapped_pixels &&
                resource_set_.resource_bindings == remaining.resource_bindings);
        remaining.resource_work = resource_set_.resource_work;
        return remaining;
    }

  private:
    void spend_resource_work(std::size_t amount)
    {
        // The slot starts with the smaller of the source and set balances.
        debit(resource_work_, amount);
        resource_set_.resource_work -= amount;
    }

    // Match T49's structural visits separately from T59's resource work.
    // A reference costs one visit, with one more for a fresh target's value.
    Claim claim(
        QPDFObjectHandle const& object, Role role, bool indirect = false, bool top_level = false)
    {
        checkpoint_();
        debit(structural_work_, 1);
        auto id = object.getObjGen();
        if (id == QPDFObjGen()) {
            require(!indirect);
            return {0, true};
        }
        auto number = id.getObj();
        require(id.getGen() == 0 && number > 0 && static_cast<std::size_t>(number) < roles_.size() &&
                object.getOwningQPDF() == &pdf_ && object.isSameObjectAs(pdf_.getObject(id)));
        auto& prior = roles_[number];
        require(prior == Role::unclaimed || prior == role);
        bool fresh = prior == Role::unclaimed;
        if (fresh && !top_level) {
            debit(structural_work_, 1);
        }
        prior = role;
        return {number, fresh};
    }

    ProjectedValue const& shape(int object) const
    {
        return projection_.values().at(object - 1);
    }

    ProjectedValue const& value_shape(ProjectedValue const& value, int number) const
    {
        if (number == 0) {
            require(value.tag != ProjectionTag::reference);
            return value;
        }
        require(value.tag == ProjectionTag::reference &&
                value.identity == (static_cast<std::uint32_t>(number) << 16));
        return shape(number);
    }

    Fields dictionary(
        QPDFObjectHandle const& value, ProjectedValue const& shape, std::size_t maximum)
    {
        checkpoint_();
        auto count = shape.keys.size();
        require(shape.tag == ProjectionTag::dictionary && count == shape.children.size() &&
                count <= maximum && count <= structural_work_ && value.isDictionary());
        // Unlike getKey()/getKeys(), this retains an explicit null entry.
        auto fields = value.getDictAsMap();
        require(fields.size() == count);
        return fields;
    }

    void detached(ProjectedValue const& value)
    {
        checkpoint_();
        debit(structural_work_, 1);
        require(value.tag != ProjectionTag::reference);
        if (value.tag == ProjectionTag::dictionary) {
            require(value.keys.empty());
        } else if (value.tag == ProjectionTag::array) {
            require(value.children.size() <= structural_work_);
            for (auto const& child : value.children) {
                detached(child);
            }
        }
    }

    void read_info(QPDFObjectHandle const& object)
    {
        auto info = claim(object, Role::info, true);
        for (auto const& [key, value] : dictionary(object, shape(info.number), 9)) {
            if (key == "/Trapped") {
                claim(value, Role::trapped);
                require(value.isName() && allowed(value.getName(), {"/True", "/False", "/Unknown"}));
            } else {
                require(allowed(key, {"/Title", "/Author", "/Subject", "/Keywords", "/Creator",
                    "/Producer", "/CreationDate", "/ModDate"}));
                claim(value, Role::string);
                require(value.isString());
            }
        }
    }

    void read_node(OriginalPageNode const& node)
    {
        auto object = claim(node.object, Role::page, true, true).number;
        auto const& fields = node.fields;
        auto parent = fields.find("/Parent");
        if (parent != fields.end()) {
            auto number = parent->second.getObjGen().getObj();
            require(roles_.at(number) == Role::page);
            declared_at_[object] = declared_at_.at(number);
        }
        auto const& projected = shape(object);
        for (std::size_t i = 0; i < projected.keys.size(); ++i) {
            checkpoint_();
            auto const& name = projected.keys[i];
            auto const& value = fields.at("/" + name);
            if (name == "Resources") {
                declared_at_[object] = object;
                auto resources = read_resources(value, projected.children[i]);
                declarations_.emplace(object, Declaration{value, std::move(resources)});
            } else if (name == "Contents") {
                read_contents(value, projected.children[i]);
            } else if (name == "MediaBox" || name == "CropBox") {
                if (claim(value, Role::box).fresh) {
                    debit(structural_work_, 4);
                }
            } else if (name == "Rotate") {
                claim(value, Role::rotation);
            } else {
                debit(structural_work_, 1);
            }
        }
    }

    Resources read_resources(QPDFObjectHandle const& value, ProjectedValue const& token)
    {
        spend_resource_work(1);
        auto object = claim(value, Role::resource);
        auto const& projected = value_shape(token, object.number);
        if (!object.fresh) {
            return resources_.at(object.number);
        }
        auto fields = dictionary(value, projected, 3);
        Resources result;
        for (std::size_t i = 0; i < projected.keys.size(); ++i) {
            checkpoint_();
            auto const& key = projected.keys[i];
            auto const& child = fields.at("/" + key);
            auto const& shape = projected.children[i];
            if (key == "Font") {
                result.fonts = name_map(child, shape, Role::fonts, font_maps_,
                    [this](auto const& font, auto const& token) { return read_font(font, token); });
            } else if (key == "XObject") {
                result.images = name_map(child, shape, Role::images, image_maps_,
                    [this](auto const& stream, auto const& token) { return read_image(stream, token); });
            } else {
                require(key == "ProcSet");
                read_proc_set(child, shape);
            }
        }
        if (object.number) {
            resources_.emplace(object.number, result);
        }
        return result;
    }

    template <typename T, typename Read>
    SharedBindings<T> name_map(
        QPDFObjectHandle const& value, ProjectedValue const& token, Role role,
        std::map<int, SharedBindings<T>>& cache, Read read)
    {
        spend_resource_work(1);
        auto object = claim(value, role);
        auto const& projected = value_shape(token, object.number);
        auto count = projected.keys.size();
        // Shared name maps still charge each alias per distinct resource dictionary.
        spend_resource_work(count);
        if (!object.fresh) {
            return cache.at(object.number);
        }
        auto fields = dictionary(value, projected, max_entries);
        auto result = std::make_shared<Bindings<T>>();
        for (std::size_t i = 0; i < count; ++i) {
            checkpoint_();
            auto const& key = projected.keys[i];
            require(!key.empty() && key.size() <= 1024 && key.find('\0') == key.npos);
            auto binding = read(fields.at("/" + key), projected.children[i]);
            require(result->emplace(key, binding).second);
        }
        if (object.number) {
            cache.emplace(object.number, result);
        }
        return result;
    }

    Font read_font(QPDFObjectHandle const& value, ProjectedValue const& token)
    {
        auto object = claim(value, Role::font);
        auto const& projected = value_shape(token, object.number);
        if (!object.fresh) {
            return fonts_.at(object.number);
        }
        auto fields = dictionary(value, projected, 4);
        debit(structural_work_, fields.size());
        require(named(fields.at("/Subtype"), {"/Type1"}) &&
                named(fields.at("/Encoding"), {"/WinAnsiEncoding"}));
        if (auto type = fields.find("/Type"); type != fields.end()) {
            require(named(type->second, {"/Font"}));
        }
        auto const& base = fields.at("/BaseFont");
        require(named(base, {"/Courier", "/Helvetica", "/Times-Roman"}));
        require(fields.size() == 3 + fields.count("/Type"));
        auto name = base.getName();
        Font result{object.number, name == "/Courier" ? BaseFont::courier :
            (name == "/Helvetica" ? BaseFont::helvetica : BaseFont::times_roman)};
        if (object.number) {
            fonts_.emplace(object.number, result);
        }
        return result;
    }

    int array_size(QPDFObjectHandle const& value, ProjectedValue const& shape, std::size_t limit)
    {
        checkpoint_();
        auto count = shape.children.size();
        require(shape.tag == ProjectionTag::array && count <= limit && value.isArray() &&
                value.getArrayNItems() == static_cast<int>(count));
        return static_cast<int>(count);
    }

    void read_proc_set(QPDFObjectHandle const& value, ProjectedValue const& token)
    {
        auto object = claim(value, Role::proc_set);
        auto const& projected = value_shape(token, object.number);
        if (!object.fresh) {
            return;
        }
        auto width = array_size(value, projected, std::min(structural_work_, max_entries));
        for (int i = 0; i < width; ++i) {
            checkpoint_();
            debit(structural_work_, 1);
            require(named(value.getArrayItem(i), {"/PDF", "/Text", "/ImageB", "/ImageC", "/ImageI"}));
        }
    }

    FrameStream const& expected_stream(int number, StreamRole role)
    {
        checkpoint_();
        auto stream = std::lower_bound(facts_.streams.begin(), facts_.streams.end(), number,
            [](FrameStream const& item, int number) { return item.object < number; });
        require(stream != facts_.streams.end() && stream->object == number && stream->role == role);
        return *stream;
    }

    void read_stream_keys(Fields const& fields, FrameStream const& expected, bool image)
    {
        debit(structural_work_, fields.size());
        require(integer(fields.at("/Length")) == static_cast<long long>(expected.raw_length));
        auto filter = fields.find("/Filter");
        if (filter != fields.end()) {
            checkpoint_();
            auto const& value = filter->second;
            require(value.getObjGen() == QPDFObjGen());
            if (value.isArray()) {
                require(value.getArrayNItems() == 1 && named(value.getArrayItem(0), {"/FlateDecode"}));
            } else {
                require(named(value, {"/FlateDecode"}));
            }
        } else if (image) {
            require(expected.raw_length == expected.decoded_length);
        }
    }

    int read_image(QPDFObjectHandle const& value, ProjectedValue const& token)
    {
        auto object = claim(value, Role::image, true);
        auto const& projected = value_shape(token, object.number);
        if (!object.fresh) {
            return object.number;
        }
        require(value.isStream());
        auto const& expected = expected_stream(object.number, StreamRole::rgb);
        auto fields = dictionary(value.getDict(), projected, 8);
        read_stream_keys(fields, expected, true);
        require(named(fields.at("/Subtype"), {"/Image"}) &&
                named(fields.at("/ColorSpace"), {"/DeviceRGB"}) &&
                integer(fields.at("/BitsPerComponent")) == 8);
        if (auto type = fields.find("/Type"); type != fields.end()) {
            require(named(type->second, {"/XObject"}));
        }
        require(fields.size() == 6 + fields.count("/Filter") + fields.count("/Type"));
        auto width = integer(fields.at("/Width"));
        auto height = integer(fields.at("/Height"));
        require(width > 0 && width <= static_cast<long long>(max_side) &&
                height > 0 && height <= static_cast<long long>(max_side));
        auto pixels = static_cast<std::size_t>(width) * static_cast<std::size_t>(height);
        require(pixels <= max_samples / 3 && 3 * pixels == expected.decoded_length &&
                width == expected.width && height == expected.height);
        debit(image_pixels_, pixels);
        debit(resource_set_.image_pixels, pixels);
        images_.emplace(object.number, OriginalImage{
            value, static_cast<std::uint16_t>(width), static_cast<std::uint16_t>(height),
        });
        return object.number;
    }

    void content_stream(QPDFObjectHandle const& value, ProjectedValue const& token)
    {
        auto object = claim(value, Role::content_stream, true);
        auto const& projected = value_shape(token, object.number);
        if (object.fresh) {
            require(value.isStream());
            auto const& expected = expected_stream(object.number, StreamRole::contents);
            auto fields = dictionary(value.getDict(), projected, 2);
            require(fields.size() == 1 + fields.count("/Filter"));
            read_stream_keys(fields, expected, false);
        }
    }

    void read_contents(QPDFObjectHandle const& value, ProjectedValue const& token)
    {
        // Claim content identities to reject conflicting image roles. Exact
        // occurrence order and every stream's payload are later gates.
        checkpoint_();
        if (token.tag == ProjectionTag::reference) {
            spend_resource_work(1);
        }
        if (value.isStream()) {
            content_stream(value, token);
            return;
        }
        auto object = claim(value, Role::contents);
        auto const& projected = value_shape(token, object.number);
        auto width = array_size(value, projected, std::min(resource_work_, max_entries));
        spend_resource_work(static_cast<std::size_t>(width));
        if (object.fresh) {
            for (int i = 0; i < width; ++i) {
                checkpoint_();
                content_stream(value.getArrayItem(i), projected.children[i]);
            }
        }
    }

    void compare_page(OriginalPage const& page, FramePage const& expected)
    {
        static Bindings<Font> const empty_fonts;
        static Bindings<int> const empty_images;
        auto object = pages_.nodes().at(page.node).object.getObjGen().getObj();
        require(object == expected.object);
        auto declaration = declared_at_.at(object);
        Resources resources;
        if (declaration) {
            spend_resource_work(1);
            auto const& original = declarations_.at(declaration);
            require(page.resources && page.resources->isSameObjectAs(original.handle));
            resources = original.resources;
        } else {
            require(!page.resources);
        }
        auto const& fonts = resources.fonts ? *resources.fonts : empty_fonts;
        auto const& images = resources.images ? *resources.images : empty_images;
        require(fonts.size() == expected.fonts.size() && images.size() == expected.images.size());
        auto count = fonts.size() + images.size();
        spend_resource_work(1 + count);
        debit(bindings_, count);
        debit(resource_set_.resource_bindings, count);

        auto font = expected.fonts.begin();
        for (auto const& [key, binding] : fonts) {
            checkpoint_();
            require(facts_.names.at(font->name) == key && font->object == binding.object &&
                    font->base == binding.base);
            ++font;
        }
        auto image = expected.images.begin();
        for (auto const& [key, object] : images) {
            checkpoint_();
            require(facts_.names.at(image->name) == key && image->object == object);
            auto const& value = images_.at(object);
            auto pixels = std::size_t{value.width} * value.height;
            debit(mapped_pixels_, pixels);
            debit(resource_set_.mapped_pixels, pixels);
            ++image;
        }
    }

    struct Declaration
    {
        QPDFObjectHandle handle;
        Resources resources;
    };

    QPDF& pdf_;
    NativePages const& pages_;
    NativeProjection const& projection_;
    FrameFacts const& facts_;
    std::function<void()> const& checkpoint_;
    std::map<int, OriginalImage>& images_;
    std::vector<Role> roles_;
    std::vector<int> declared_at_;
    FrameBudget resource_set_;
    std::size_t structural_work_ = max_work;
    std::size_t resource_work_;
    std::size_t image_pixels_ = 16'000'000;
    std::size_t mapped_pixels_ = 32'000'000;
    std::size_t bindings_ = 32'768;
    std::map<int, Declaration> declarations_;
    std::map<int, Resources> resources_;
    std::map<int, SharedBindings<Font>> font_maps_;
    std::map<int, SharedBindings<int>> image_maps_;
    std::map<int, Font> fonts_;
};

} // namespace

std::unique_ptr<NativeResources> NativeResources::check(
    std::unique_ptr<NativePages> pages, NativeLayout::Cancelled const& cancelled) noexcept
{
    try {
        require(pages && !cancelled());
        auto result = std::unique_ptr<NativeResources>(new NativeResources(std::move(pages)));
        auto const& frame = result->pages().frame();
        auto const& projection = frame.projection();
        auto& native = *projection.native_;
        std::function<void()> checkpoint = [&] { native.check_clean(cancelled); };
        checkpoint();
        result->remaining_ =
            Walk(native.pdf_, result->pages(), frame.entering_, checkpoint, result->images_).read();
        // Resource agreement reads the original graph without invoking resource
        // normalization. Recheck all native values before handing off the owner.
        native.compare(projection.layout(), cancelled);
        projection.verify_values(100'000, cancelled);
        checkpoint();
        return result;
    } catch (...) {
        return nullptr;
    }
}

} // namespace opencharter::signing
