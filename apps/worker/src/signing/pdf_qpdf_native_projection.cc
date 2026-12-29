// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_projection.hh"

#include <qpdf/QPDFCryptoProvider.hh>

#include <algorithm>
#include <charconv>
#include <set>
#include <utility>

namespace opencharter::signing {
namespace {

constexpr std::size_t mib = 1024 * 1024;
constexpr std::size_t max_work = 100'000;
constexpr std::size_t max_depth = 32;
constexpr std::size_t max_entries = 4096;
constexpr std::size_t header_size = 71;
constexpr std::string_view magic{"OCPDFPV\0", 8};

struct Rejected {};

void require(bool condition)
{
    if (!condition) {
        throw Rejected{};
    }
}

bool digit(char byte)
{
    return byte >= '0' && byte <= '9';
}

void check_number(std::string_view bytes, ProjectionTag tag)
{
    require(!bytes.empty());
    if (bytes.front() == '+' || bytes.front() == '-') {
        bytes.remove_prefix(1);
    }
    bool point = false;
    bool digits = false;
    for (char byte : bytes) {
        if (byte == '.') {
            require(!point);
            point = true;
        } else {
            require(digit(byte));
            digits = true;
        }
    }
    require(digits && point == (tag == ProjectionTag::real));
}

bool is_string(ProjectedValue const& value)
{
    return value.tag == ProjectionTag::literal || value.tag == ProjectionTag::hex;
}

ProjectedValue const* field(ProjectedValue const& dictionary, std::string_view key)
{
    auto it = std::find(dictionary.keys.begin(), dictionary.keys.end(), key);
    return it == dictionary.keys.end() ? nullptr : &dictionary.children[it - dictionary.keys.begin()];
}

int number(std::uint32_t identity, std::size_t objects)
{
    auto value = identity >> 16;
    require((identity & 0xffff) == 0 && value > 0 && value <= objects);
    return static_cast<int>(value);
}

class Reader
{
  public:
    Reader(std::string_view bytes, ProjectionScope const& scope, NativeLayout::Cancelled const& cancelled):
        bytes_(bytes),
        cancelled_(cancelled),
        initial_work_(std::min(max_work, scope.remaining.value_work)),
        work_(initial_work_),
        octets_(scope.source_size)
    {
        require(
            scope.ordinal >= 0 && scope.ordinal < scope.document_count && scope.document_count <= 8 &&
            scope.source_size > 8 && scope.source_size <= std::min(8 * mib, scope.remaining.source_bytes) &&
            bytes.size() >= header_size && bytes.size() <= std::min(9 * mib, scope.remaining.projection_bytes));
    }

    std::string_view take(std::size_t count)
    {
        require(count <= bytes_.size());
        auto start = bytes_.substr(0, count);
        bytes_.remove_prefix(count);
        return start;
    }

    std::uint32_t integer(std::size_t size)
    {
        std::uint32_t result = 0;
        for (unsigned char byte : take(size)) {
            result = (result << 8) | byte;
        }
        return result;
    }

    std::size_t header(LayoutExpectations& layout, ProjectionScope const& scope)
    {
        auto total = bytes_.size();
        require(take(8) == magic && integer(2) == 1 && integer(2) == 0 && integer(4) == total);
        require(integer(2) == static_cast<unsigned>(scope.ordinal));
        require(integer(2) == static_cast<unsigned>(scope.document_count));
        require(integer(4) == scope.source_size);
        auto digest = take(scope.source_digest.size());
        require(digest == std::string_view(
            reinterpret_cast<char const*>(scope.source_digest.data()), scope.source_digest.size()));
        layout.ordinal = scope.ordinal;
        layout.document_count = scope.document_count;
        layout.source_size = scope.source_size;
        auto minor = integer(1);
        require(minor >= '4' && minor <= '7');
        layout.version_minor = static_cast<char>(minor);
        layout.body_offset = integer(4);
        layout.xref_offset = integer(4);
        layout.footer_offset = integer(4);
        require(
            layout.body_offset >= 9 && layout.body_offset < layout.xref_offset &&
            layout.xref_offset < layout.footer_offset && layout.footer_offset < layout.source_size &&
            layout.footer_offset - layout.xref_offset > 4);
        objects_ = integer(2);
        require(objects_ > 0 && objects_ <= std::min<std::size_t>(16'383, scope.remaining.objects));
        require(objects_ <= bytes_.size() / 10);
        charge(objects_);
        return objects_;
    }

    ProjectedValue trailer()
    {
        charge(1);
        return value(0, 4);
    }

    ProjectedValue object_value() { return value(0, max_entries); }
    bool at_end() const { return bytes_.empty(); }
    std::size_t value_work() const { return initial_work_ - work_; }

  private:
    ProjectedValue value(std::size_t depth, std::size_t entry_limit)
    {
        require(!cancelled_());
        auto tag = integer(1);
        require(tag <= static_cast<unsigned>(ProjectionTag::dictionary));
        ProjectedValue result{};
        result.tag = static_cast<ProjectionTag>(tag);
        switch (result.tag) {
        case ProjectionTag::null_value:
        case ProjectionTag::false_value:
        case ProjectionTag::true_value:
            break;
        case ProjectionTag::integer:
        case ProjectionTag::real:
            result.octets = octets(64);
            check_number(result.octets, result.tag);
            break;
        case ProjectionTag::name:
            result.octets = name();
            break;
        case ProjectionTag::literal:
            result.octets = octets(65'536);
            break;
        case ProjectionTag::hex:
            result.octets = octets(32'768);
            break;
        case ProjectionTag::reference:
            result.identity = integer(4);
            (void)number(result.identity, objects_);
            break;
        case ProjectionTag::array:
        case ProjectionTag::dictionary:
            container(result, depth, entry_limit);
            break;
        }
        return result;
    }

    void charge(std::size_t work)
    {
        require(work <= work_);
        work_ -= work;
    }

    std::string_view octets(std::size_t maximum)
    {
        auto length = integer(4);
        require(length <= maximum && length <= octets_);
        octets_ -= length;
        return take(length);
    }

    std::string_view name()
    {
        auto bytes = octets(1024);
        require(!bytes.empty() && bytes.find('\0') == std::string_view::npos);
        return bytes;
    }

    void container(ProjectedValue& result, std::size_t depth, std::size_t entry_limit)
    {
        require(depth < max_depth);
        auto count = integer(4);
        bool dictionary = result.tag == ProjectionTag::dictionary;
        // Each array entry has a tag. Each dictionary entry also needs a
        // nonempty length-prefixed key and its own unit of work.
        require(
            count <= entry_limit && count <= bytes_.size() / (dictionary ? 6 : 1));
        charge(count * (dictionary ? 2 : 1));
        result.children.reserve(count);
        if (dictionary) {
            result.keys.reserve(count);
        }
        std::set<std::string_view> keys;
        for (std::uint32_t i = 0; i < count; ++i) {
            if (dictionary) {
                require(!cancelled_());
                auto key = name();
                require(keys.insert(key).second);
                result.keys.emplace_back(key);
            }
            result.children.push_back(value(depth + 1, max_entries));
        }
    }

    std::string_view bytes_;
    NativeLayout::Cancelled const& cancelled_;
    std::size_t initial_work_;
    std::size_t work_;
    std::size_t octets_;
    std::size_t objects_ = 0;
};

void trailer_layout(ProjectedValue const& trailer, LayoutExpectations& layout, std::size_t count)
{
    require(trailer.tag == ProjectionTag::dictionary);
    for (std::size_t i = 0; i < trailer.keys.size(); ++i) {
        auto const& key = trailer.keys[i];
        auto const& value = trailer.children[i];
        if (key == "Size") {
            require(value.tag == ProjectionTag::integer && value.octets == std::to_string(count + 1));
        } else if (key == "Root" || key == "Info") {
            require(value.tag == ProjectionTag::reference);
            auto object = number(value.identity, count);
            if (key == "Root") {
                layout.root = object;
            } else {
                layout.info = object;
            }
        } else {
            require(
                key == "ID" && value.tag == ProjectionTag::array && value.children.size() == 2 &&
                is_string(value.children[0]) && is_string(value.children[1]));
            layout.has_id = true;
        }
    }
    require(layout.root != 0 && field(trailer, "Size") && layout.info != layout.root);
}

ObjectKind kind(ProjectedValue const& value, std::optional<ByteRange> payload)
{
    if (value.tag == ProjectionTag::dictionary) {
        auto type = field(value, "Type");
        require(
            !field(value, "Linearized") &&
            (!type || (type->tag == ProjectionTag::name && type->octets != "XRef" && type->octets != "ObjStm")));
    }
    if (payload) {
        auto length = field(value, "Length");
        require(
            value.tag == ProjectionTag::dictionary && length && length->tag == ProjectionTag::integer &&
            length->octets == std::to_string(payload->length));
        return ObjectKind::stream;
    }
    switch (value.tag) {
    case ProjectionTag::null_value: return ObjectKind::null_value;
    case ProjectionTag::false_value:
    case ProjectionTag::true_value: return ObjectKind::boolean;
    case ProjectionTag::integer: return ObjectKind::integer;
    case ProjectionTag::real: return ObjectKind::real;
    case ProjectionTag::name: return ObjectKind::name;
    case ProjectionTag::literal:
    case ProjectionTag::hex: return ObjectKind::string;
    case ProjectionTag::array: return ObjectKind::array;
    case ProjectionTag::dictionary: return ObjectKind::dictionary;
    case ProjectionTag::reference: break; // T146 requires a value at each indirect object boundary.
    }
    throw Rejected{};
}

void check_source_digest(
    std::string_view source, ProjectionScope const& scope, NativeLayout::Cancelled const& cancelled)
{
    // Compare against the separately supplied T99 digest of this isolated slot.
    // The already qualified qpdf provider supplies SHA-256 without new linkage.
    require(!cancelled());
    auto hash = QPDFCryptoProvider::getImpl();
    hash->SHA2_init(256);
    while (!source.empty()) {
        require(!cancelled());
        auto size = std::min<std::size_t>(source.size(), 64 * 1024);
        hash->SHA2_update(reinterpret_cast<unsigned char const*>(source.data()), size);
        source.remove_prefix(size);
    }
    hash->SHA2_finalize();
    auto digest = hash->SHA2_digest();
    require(digest == std::string_view(
        reinterpret_cast<char const*>(scope.source_digest.data()), scope.source_digest.size()));
}

long long exact_integer(std::string_view token)
{
    // The reader has checked the grammar. from_chars handles the full signed
    // range and leading zeroes, but does not accept a leading plus.
    if (token.front() == '+') {
        token.remove_prefix(1);
    }
    long long value = 0;
    auto end = token.data() + token.size();
    auto parsed = std::from_chars(token.data(), end, value);
    require(parsed.ec == std::errc{} && parsed.ptr == end);
    return value;
}

class ValueAgreement
{
  public:
    ValueAgreement(
        QPDF& pdf, std::vector<ObjectLayout> const& objects,
        std::size_t work, std::function<void()> const& checkpoint):
        pdf_(pdf), objects_(objects), work_(std::min(max_work, work)), checkpoint_(checkpoint)
    {
    }

    void compare(ProjectedValue const& trailer, std::vector<ProjectedValue> const& values)
    {
        require(objects_.size() == values.size());
        charge(values.size() + 1); // Top-level values and the trailer.
        checkpoint_();
        value(pdf_.getTrailer(), trailer, {}, 0);
        for (std::size_t i = 0; i < values.size(); ++i) {
            checkpoint_();
            auto const& fact = objects_[i];
            QPDFObjGen identity(fact.number, fact.generation);
            auto object = pdf_.getObject(identity);
            require(object.getObjGen() == identity && object.getOwningQPDF() == &pdf_);
            if (fact.payload) {
                require(object.isStream());
                value(object.getDict(), values[i], {}, 0);
            } else {
                value(object, values[i], identity, 0);
            }
        }
        checkpoint_();
    }

  private:
    void charge(std::size_t amount)
    {
        require(amount <= work_);
        work_ -= amount;
    }

    void value(
        QPDFObjectHandle const& native, ProjectedValue const& expected,
        QPDFObjGen boundary, std::size_t depth)
    {
        checkpoint_();
        if (expected.tag != ProjectionTag::reference) {
            require(native.getObjGen() == boundary);
        }
        switch (expected.tag) {
        case ProjectionTag::null_value:
            require(native.isNull());
            break;
        case ProjectionTag::false_value:
        case ProjectionTag::true_value:
            require(native.isBool() && native.getBoolValue() == (expected.tag == ProjectionTag::true_value));
            break;
        case ProjectionTag::integer:
            require(native.isInteger() && native.getIntValue() == exact_integer(expected.octets));
            break;
        case ProjectionTag::real:
            // The pinned parser retains the decimal spelling. This also
            // distinguishes digits below binary floating-point precision.
            require(native.isReal() && native.getRealValue() == expected.octets);
            break;
        case ProjectionTag::name:
            require(native.isName() && native.getName() == "/" + expected.octets);
            break;
        case ProjectionTag::literal:
        case ProjectionTag::hex:
            require(native.isString() && native.getStringValue() == expected.octets);
            break;
        case ProjectionTag::array:
            require(native.isArray());
            array(native, expected, depth);
            break;
        case ProjectionTag::dictionary:
            require(native.isDictionary());
            dictionary(native, expected, depth);
            break;
        case ProjectionTag::reference: {
            // Check the already qualified target record without resolving the
            // handle. A literal null is allowed only as a value, never as a target.
            auto target = number(expected.identity, objects_.size());
            auto const& fact = objects_[target - 1];
            QPDFObjGen identity(target, expected.identity & 0xffff);
            require(boundary == QPDFObjGen() && native.getObjGen() == identity &&
                native.getOwningQPDF() == &pdf_ && fact.kind != ObjectKind::null_value);
            break;
        }
        }
        checkpoint_();
    }

    void array(QPDFObjectHandle const& native, ProjectedValue const& expected, std::size_t depth)
    {
        auto count = expected.children.size();
        require(depth < max_depth && count <= max_entries);
        charge(count);
        require(native.getArrayNItems() == static_cast<int>(count));
        for (std::size_t i = 0; i < count; ++i) {
            // qpdf can synthesize a direct null for an in-range sparse entry.
            // The independent projection supplies the exact serialized position.
            checkpoint_();
            value(native.getArrayItem(static_cast<int>(i)), expected.children[i], {}, depth + 1);
        }
    }

    void dictionary(QPDFObjectHandle const& native, ProjectedValue const& expected, std::size_t depth)
    {
        auto count = expected.children.size();
        require(depth < max_depth && count <= max_entries && expected.keys.size() == count);
        charge(2 * count);
        // The snapshot of this preflight-bounded dictionary retains null keys
        // and raw handles. getKeys() and dictionary iteration omit nulls.
        auto fields = native.getDictAsMap();
        require(fields.size() == count);
        for (std::size_t i = 0; i < count; ++i) {
            checkpoint_();
            auto found = fields.find("/" + expected.keys[i]);
            require(found != fields.end());
            value(found->second, expected.children[i], {}, depth + 1);
        }
    }

    QPDF& pdf_;
    std::vector<ObjectLayout> const& objects_;
    std::size_t work_;
    std::function<void()> const& checkpoint_;
};

} // namespace

std::unique_ptr<NativeProjection> NativeProjection::read(
    std::string_view projection,
    ProjectionScope const& scope,
    NativeLayout::Cancelled const& cancelled)
{
    require(!cancelled());
    Reader reader(projection, scope, cancelled);
    auto result = std::unique_ptr<NativeProjection>(new NativeProjection());
    auto& layout = result->layout_;
    auto count = reader.header(layout, scope);
    result->trailer_ = reader.trailer();
    trailer_layout(result->trailer_, layout, count);
    layout.objects.reserve(count);
    result->values_.reserve(count);

    auto& remaining = result->remaining_;
    remaining = scope.remaining;
    remaining.source_bytes -= scope.source_size;
    remaining.projection_bytes -= projection.size();
    remaining.objects -= count;
    auto streams = std::size_t{2048};
    auto raw = scope.source_size;
    for (std::size_t i = 1; i <= count; ++i) {
        require(!cancelled());
        auto object = number(reader.integer(4), count);
        require(static_cast<std::size_t>(object) == i);
        auto offset = reader.integer(4);
        auto stream = reader.integer(1);
        require(offset >= layout.body_offset && offset < layout.xref_offset && stream <= 1);
        std::optional<ByteRange> payload;
        if (stream) {
            auto start = reader.integer(4);
            auto length = reader.integer(4);
            require(streams > 0 && remaining.streams > 0 && start > offset && start < layout.xref_offset);
            require(length <= raw && length <= remaining.raw_bytes && length < layout.xref_offset - start);
            --streams;
            --remaining.streams;
            raw -= length;
            remaining.raw_bytes -= length;
            payload = ByteRange{start, length};
        }
        auto value = reader.object_value();
        layout.objects.push_back({object, 0, offset, kind(value, payload), payload});
        result->values_.push_back(std::move(value));
    }
    require(reader.at_end() && !cancelled());
    remaining.value_work -= reader.value_work();
    return result;
}

void NativeProjection::open_native(
    std::string source, ProjectionScope const& scope, NativeLayout::Cancelled const& cancelled)
{
    require(source.size() == scope.source_size);
    check_source_digest(source, scope, cancelled);
    native_ = NativeLayout::open_owned(
        std::move(source), layout_,
        {scope.ordinal, scope.document_count, scope.remaining.source_bytes, scope.remaining.value_work},
        cancelled);
    verify_values(scope.remaining.value_work, cancelled);
}

void NativeProjection::verify_values(std::size_t work, NativeLayout::Cancelled const& cancelled) const
{
    auto& native = *native_;
    std::function<void()> checkpoint = [&] { native.check_clean(cancelled); };
    ValueAgreement(native.pdf_, layout_.objects, work, checkpoint).compare(trailer_, values_);
}

std::unique_ptr<NativeProjection> NativeProjection::open(
    std::string_view source,
    std::string_view projection,
    ProjectionScope const& scope,
    NativeLayout::Cancelled const& cancelled) noexcept
{
    try {
        require(!cancelled() && source.size() == scope.source_size);
        auto result = read(projection, scope, cancelled);
        result->open_native(std::string(source), scope, cancelled);
        return result;
    } catch (...) {
        return nullptr;
    }
}

} // namespace opencharter::signing
