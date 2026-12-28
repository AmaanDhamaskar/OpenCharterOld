// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_layout.hh"

#include <qpdf/QPDFLogger.hh>

#include <algorithm>

namespace opencharter::signing {
namespace {

constexpr std::string_view qpdf_version = "12.4.4";
static_assert(QPDF_VERSION == qpdf_version);
constexpr std::size_t max_source = 8 * 1024 * 1024;
constexpr std::size_t max_objects = 16'383;
constexpr int max_documents = 8;
constexpr std::string_view layout_space = " \t\r\n";
constexpr std::string_view pdf_space{"\0\t\n\f\r ", 6};

struct Rejected {};

void require(bool condition)
{
    if (!condition) {
        throw Rejected{};
    }
}

bool eol(char ch)
{
    return ch == '\r' || ch == '\n';
}

void take(std::string_view& bytes, std::string_view prefix)
{
    require(bytes.substr(0, prefix.size()) == prefix);
    bytes.remove_prefix(prefix.size());
}

void take_eol(std::string_view& bytes)
{
    require(!bytes.empty() && eol(bytes.front()));
    bytes.remove_prefix(bytes.substr(0, 2) == "\r\n" ? 2 : 1);
}

void check_footer(std::string_view footer, std::size_t xref)
{
    // T139 records the single CR or LF immediately before the footer keyword.
    require(!footer.empty() && eol(footer.front()) && footer.size() <= 45);
    footer.remove_prefix(1);
    take(footer, "startxref");
    take_eol(footer);
    take(footer, std::to_string(xref));
    take_eol(footer);
    take(footer, "%%EOF");
    if (!footer.empty()) {
        take_eol(footer);
    }
    require(footer.empty());
}

qpdf_object_type_e native_kind(ObjectKind kind)
{
    switch (kind) {
    case ObjectKind::null_value: return ot_null;
    case ObjectKind::boolean: return ot_boolean;
    case ObjectKind::integer: return ot_integer;
    case ObjectKind::real: return ot_real;
    case ObjectKind::string: return ot_string;
    case ObjectKind::name: return ot_name;
    case ObjectKind::array: return ot_array;
    case ObjectKind::dictionary: return ot_dictionary;
    case ObjectKind::stream: return ot_stream;
    }
    throw Rejected{};
}

void check_endobj(std::string_view bytes)
{
    auto pos = bytes.find_first_not_of(layout_space);
    require(pos != 0 && pos != std::string_view::npos);
    bytes.remove_prefix(pos);
    take(bytes, "endobj");
    require(!bytes.empty() && bytes.find_first_not_of(layout_space) == std::string_view::npos);
}

void prove_null(std::string_view bytes)
{
    // A qpdf null alone is ambiguous: an unresolved or missing object can
    // produce one. Verify the literal value at this exact object boundary.
    while (true) {
        auto pos = bytes.find_first_not_of(pdf_space);
        require(pos != std::string_view::npos);
        bytes.remove_prefix(pos);
        if (bytes.front() != '%') {
            break;
        }
        auto end = bytes.find_first_of("\r\n");
        require(end != std::string_view::npos);
        bytes.remove_prefix(end + 1);
    }
    take(bytes, "null");
    check_endobj(bytes);
}

void check_object_range(std::string_view source, ObjectLayout const& object, std::size_t end)
{
    require(object.offset < end && eol(source[object.offset - 1]));
    auto body = source.substr(object.offset, end - object.offset);
    auto header = std::to_string(object.number) + " 0 obj";
    take(body, header);
    require(!body.empty() && eol(body.front()));
    if (object.kind == ObjectKind::null_value) {
        prove_null(body);
    }
    if (object.payload) {
        auto const& payload = *object.payload;
        auto header_end = object.offset + header.size();
        require(header_end < payload.offset && payload.offset < end && payload.length < end - payload.offset);
        auto prefix = source.substr(header_end, payload.offset - header_end);
        require(
            (prefix.size() >= 7 && prefix.substr(prefix.size() - 7) == "stream\n") ||
            (prefix.size() >= 8 && prefix.substr(prefix.size() - 8) == "stream\r\n"));
        auto suffix = source.substr(payload.offset + payload.length, end - payload.offset - payload.length);
        take(suffix, suffix.substr(0, 2) == "\r\n" ? "\r\n" : "\n");
        take(suffix, "endstream");
        check_endobj(suffix);
    }
}

void check_layout(
    std::string_view source,
    LayoutExpectations const& expected,
    LayoutScope const& scope,
    NativeLayout::Cancelled const& cancelled)
{
    require(!cancelled());
    require(
        scope.ordinal >= 0 && scope.ordinal < scope.document_count && scope.document_count <= max_documents &&
        scope.ordinal == expected.ordinal && scope.document_count == expected.document_count);
    require(!expected.objects.empty() && expected.objects.size() <= max_objects);
    require(
        expected.version_minor >= '4' && expected.version_minor <= '7' && source.substr(0, 7) == "%PDF-1." &&
        source[7] == expected.version_minor && eol(source[8]));
    require(
        expected.body_offset >= 9 && expected.body_offset < expected.xref_offset &&
        expected.xref_offset < expected.footer_offset && expected.footer_offset < source.size() &&
        expected.footer_offset - expected.xref_offset > 4);
    require(
        eol(source[expected.body_offset - 1]) && eol(source[expected.xref_offset - 1]) &&
        source.substr(expected.xref_offset, 4) == "xref" && eol(source[expected.xref_offset + 4]));
    check_footer(source.substr(expected.footer_offset), expected.xref_offset);

    auto is_dictionary = [&expected](int number) {
        return number > 0 && static_cast<std::size_t>(number) <= expected.objects.size() &&
            expected.objects[number - 1].kind == ObjectKind::dictionary;
    };
    require(is_dictionary(expected.root));
    require(!expected.info || (*expected.info != expected.root && is_dictionary(*expected.info)));

    std::vector<ObjectLayout const*> physical;
    physical.reserve(expected.objects.size());
    for (auto const& object : expected.objects) {
        require(!cancelled());
        require(
            object.number == static_cast<int>(physical.size() + 1) && object.generation == 0 &&
            object.offset >= expected.body_offset && object.offset < expected.xref_offset &&
            object.payload.has_value() == (object.kind == ObjectKind::stream));
        (void)native_kind(object.kind);
        physical.push_back(&object);
    }
    std::sort(physical.begin(), physical.end(), [](auto lhs, auto rhs) { return lhs->offset < rhs->offset; });
    for (std::size_t i = 0; i < physical.size(); ++i) {
        require(!cancelled());
        auto end = i + 1 < physical.size() ? physical[i + 1]->offset : expected.xref_offset;
        check_object_range(source, *physical[i], end);
    }
}

void check_xref(QPDF& pdf, LayoutExpectations const& expected)
{
    auto xref = pdf.getXRefTable();
    auto entry = xref.begin();
    if (entry != xref.end() && entry->first == QPDFObjGen(0, 65535)) {
        require(entry->second.getType() == 0);
        xref.erase(entry);
    }
    require(xref.size() == expected.objects.size());
    entry = xref.begin();
    for (auto const& object : expected.objects) {
        require(
            entry->first == QPDFObjGen(object.number, 0) && entry->second.getType() == 1 &&
            entry->second.getOffset() == static_cast<qpdf_offset_t>(object.offset));
        ++entry;
    }
}

void check_trailer(QPDF& pdf, LayoutExpectations const& expected)
{
    auto trailer = pdf.getTrailer();
    require(trailer.getObjGen() == QPDFObjGen() && trailer.isDictionary());
    // This API retains explicit nulls, so an unknown key with a null value
    // cannot disappear from the closed trailer comparison.
    auto fields = trailer.getDictAsMap();
    require(fields.size() == 2u + expected.info.has_value() + expected.has_id);

    auto size = fields.at("/Size");
    require(
        size.getObjGen() == QPDFObjGen() && size.isInteger() &&
        size.getIntValue() == static_cast<long long>(expected.objects.size() + 1));
    auto root = fields.at("/Root");
    require(root.getObjGen() == QPDFObjGen(expected.root, 0) && root.isDictionary());
    require(root.isSameObjectAs(pdf.getRoot()));
    auto type = root.getKey("/Type");
    require(type.getObjGen() == QPDFObjGen() && type.isName() && type.getName() == "/Catalog");

    if (expected.info) {
        auto info = fields.at("/Info");
        require(info.getObjGen() == QPDFObjGen(*expected.info, 0) && info.isDictionary());
    }
    if (expected.has_id) {
        auto ids = fields.at("/ID");
        require(ids.getObjGen() == QPDFObjGen() && ids.isArray() && ids.getArrayNItems() == 2);
        for (int i = 0; i < 2; ++i) {
            auto id = ids.getArrayItem(i);
            require(id.getObjGen() == QPDFObjGen() && id.isString());
        }
    }
}

} // namespace

class NativeLayout::PrivateLog: public Pipeline
{
  public:
    PrivateLog(): Pipeline("private", nullptr) {}
    void write(unsigned char const*, std::size_t) override { wrote = true; }
    void finish() override {}
    bool wrote = false;
};

NativeLayout::NativeLayout(std::string_view source):
    source_(source),
    diagnostics_(std::make_shared<PrivateLog>()),
    save_(std::make_shared<PrivateLog>()),
    logger_(QPDFLogger::create())
{
    logger_->setInfo(diagnostics_);
    logger_->setWarn(diagnostics_);
    logger_->setError(diagnostics_);
    logger_->setSave(save_, false);
    pdf_.setLogger(logger_);
    pdf_.setAttemptRecovery(false);
    pdf_.setIgnoreXRefStreams(true);
    pdf_.setSuppressWarnings(true);
    // With qpdf 12.4.4 a nonzero setMaxWarnings triggers page-cache population
    // during open. Leave the original tree for the later bounded traversal.
}

void NativeLayout::check_clean(Cancelled const& cancelled) const
{
    require(!pdf_.anyWarnings() && !diagnostics_->wrote && !save_->wrote && !cancelled());
}

void NativeLayout::compare(LayoutExpectations const& expected, Cancelled const& cancelled)
{
    check_clean(cancelled);
    require(std::string_view(pdf_.getPDFVersion()) == std::string_view(source_).substr(5, 3));
    require(!pdf_.isEncrypted());
    check_xref(pdf_, expected);
    check_clean(cancelled);
    check_trailer(pdf_, expected);
    check_clean(cancelled);
    require(!pdf_.isLinearized());
    check_clean(cancelled);

    for (auto const& fact : expected.objects) {
        require(!cancelled());
        QPDFObjGen identity(fact.number, 0);
        auto object = pdf_.getObject(identity);
        require(
            object.getObjGen() == identity && object.getTypeCode() == native_kind(fact.kind) &&
            object.getObjGen() == identity && object.getOwningQPDF() == &pdf_);
        check_clean(cancelled);
    }
}

std::unique_ptr<NativeLayout> NativeLayout::open(
    std::string_view source,
    LayoutExpectations const& expected,
    LayoutScope const& scope,
    Cancelled const& cancelled) noexcept
{
    try {
        require(
            !cancelled() && source.size() > 8 && source.size() == expected.source_size &&
            source.size() <= std::min(scope.remaining_source_bytes, max_source));
        require(QPDF::QPDFVersion() == qpdf_version);
        check_layout(source, expected, scope, cancelled);
        require(!cancelled());
        auto result = std::unique_ptr<NativeLayout>(new NativeLayout(source));
        require(!cancelled());
        result->pdf_.processMemoryFile("private", result->source_.data(), result->source_.size());
        result->compare(expected, cancelled);
        result->check_clean(cancelled);
        return result;
    } catch (...) {
        return nullptr;
    }
}

} // namespace opencharter::signing
