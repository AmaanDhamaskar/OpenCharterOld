// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_layout.hh"

#include <qpdf/QPDFLogger.hh>

#include <algorithm>
#include <utility>

namespace opencharter::signing {
namespace {

constexpr std::string_view qpdf_version = "12.4.4";
static_assert(QPDF_VERSION == qpdf_version);
constexpr std::size_t max_source = 8 * 1024 * 1024;
constexpr std::size_t max_objects = 16'383;
constexpr int max_documents = 8;
constexpr std::string_view layout_space = " \t\r\n";
constexpr std::string_view pdf_space{"\0\t\n\f\r ", 6};
constexpr std::string_view token_delimiters{"\0\t\n\f\r ()<>[]/%", 14};
constexpr std::string_view hex_and_space{"\0\t\n\f\r 0123456789abcdefABCDEF", 28};
constexpr std::size_t max_value_work = 100'000;
constexpr std::size_t max_depth = 32;
constexpr std::size_t max_entries = 4096;
constexpr std::size_t max_string = 65'538;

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

std::size_t header_end(std::string_view source, char minor)
{
    require(minor >= '4' && minor <= '7' && source.substr(0, 7) == "%PDF-1." && source[7] == minor);
    auto rest = source.substr(8);
    take_eol(rest);
    if (rest.substr(0, 1) == "%") {
        rest.remove_prefix(1);
        auto end = rest.substr(0, 32).find_first_of("\r\n");
        require(end >= 4 && end <= 31);
        require(std::all_of(rest.begin(), rest.begin() + end, [](unsigned char byte) { return byte >= 0x80; }));
        rest.remove_prefix(end);
        take_eol(rest);
    }
    return source.size() - rest.size();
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

bool digit(char byte)
{
    return byte >= '0' && byte <= '9';
}

unsigned hex_digit(char byte)
{
    if (digit(byte)) {
        return byte - '0';
    }
    if (byte >= 'A' && byte <= 'F') {
        return byte - 'A' + 10;
    }
    require(byte >= 'a' && byte <= 'f');
    return byte - 'a' + 10;
}

bool length_name(std::string_view name)
{
    require(name.size() > 1 && name.front() == '/');
    constexpr std::string_view key = "Length";
    std::size_t matched = 0;
    bool equal = true;
    for (std::size_t i = 1; i < name.size(); ++i) {
        auto byte = static_cast<unsigned char>(name[i]);
        require(byte >= 0x21 && byte <= 0x7e && byte != '{' && byte != '}');
        if (byte == '#') {
            require(name.size() - i > 2);
            byte = static_cast<unsigned char>(16 * hex_digit(name[i + 1]) + hex_digit(name[i + 2]));
            require(byte != 0);
            i += 2;
        }
        if (matched == key.size() || byte != key[matched]) {
            equal = false;
        } else {
            ++matched;
        }
    }
    return equal && matched == key.size();
}

std::size_t literal_end(std::string_view body)
{
    auto limit = std::min(body.size(), max_string);
    std::size_t depth = 1;
    for (std::size_t i = 1; i < limit; ++i) {
        if (body[i] == '\\') {
            // Octal tails and a second byte of CRLF cannot change delimiters.
            constexpr std::string_view escapes = "nrtbf()\\\r\n01234567";
            require(++i < limit && escapes.find(body[i]) != std::string_view::npos);
        } else if (body[i] == '(') {
            require(++depth <= max_depth);
        } else if (body[i] == ')' && --depth == 0) {
            return i + 1;
        }
    }
    throw Rejected{};
}

// Scan T139's stream dictionary grammar without constructing values. The first
// complete outer dictionary determines where the stream delimiter can begin.
class StreamDictionary
{
  public:
    StreamDictionary(
        std::string_view body, std::size_t& work, std::size_t object_count,
        NativeLayout::Cancelled const& cancelled):
        rest_(body), work_(work), object_count_(object_count), cancelled_(cancelled)
    {
    }

    std::string_view payload(std::size_t expected_length)
    {
        require(next() == "<<");
        value_work();
        dictionary(0, std::to_string(expected_length));
        auto space = rest_.find_first_not_of(layout_space);
        require(space != 0 && space != std::string_view::npos);
        rest_.remove_prefix(space);
        take(rest_, "stream");
        take(rest_, rest_.substr(0, 2) == "\r\n" ? "\r\n" : "\n");
        return rest_;
    }

  private:
    void value_work()
    {
        require(work_ > 0 && !cancelled_());
        --work_;
    }

    std::string_view next()
    {
        do {
            require(!cancelled_());
            auto start = rest_.find_first_not_of(pdf_space);
            require(start != std::string_view::npos);
            rest_.remove_prefix(start);
            if (rest_.front() != '%') {
                break;
            }
            auto end = rest_.find_first_of("\r\n");
            require(end != std::string_view::npos);
            rest_.remove_prefix(end);
        } while (true);

        auto first = rest_.front();
        std::size_t size;
        if (first == '(') {
            size = literal_end(rest_);
        } else if (rest_.substr(0, 2) == "<<" || rest_.substr(0, 2) == ">>") {
            size = 2;
        } else if (first == '<') {
            auto hex = rest_.substr(1, max_string - 1);
            auto end = hex.find_first_not_of(hex_and_space);
            require(end != std::string_view::npos && hex[end] == '>');
            size = end + 2;
        } else if (first == '[' || first == ']') {
            size = 1;
        } else {
            auto limit = first == '/' ? 1025u : 64u;
            auto token = rest_.substr(0, limit + 1);
            auto end = token.find_first_of(token_delimiters, first == '/' ? 1 : 0);
            size = std::min(end, token.size());
            require(size > 0 && size <= limit);
        }
        auto token = rest_.substr(0, size);
        rest_.remove_prefix(size);
        return token;
    }

    void dictionary(std::size_t depth, std::string_view length = {})
    {
        require(depth < max_depth);
        std::size_t entries = 0;
        bool found_length = false;
        for (auto key = next(); key != ">>"; key = next()) {
            require(++entries <= max_entries);
            value_work();
            bool is_length = length_name(key);
            auto item = next();
            if (!length.empty() && is_length) {
                value_work();
                require(!found_length && item == length);
                found_length = true;
            } else {
                value(item, depth + 1);
            }
        }
        require(length.empty() || found_length);
    }

    void value(std::string_view token, std::size_t depth)
    {
        value_work();
        if (token == "<<") {
            dictionary(depth);
        } else if (token == "[") {
            require(depth < max_depth);
            std::size_t entries = 0;
            for (auto item = next(); item != "]"; item = next()) {
                require(++entries <= max_entries);
                value(item, depth + 1);
            }
        } else if (token.front() == '/') {
            (void)length_name(token);
        } else if (token.front() != '(' && token.front() != '<' &&
                   token != "true" && token != "false" && token != "null") {
            number(token);
        }
    }

    void number(std::string_view token)
    {
        auto digits = token;
        if (digits.front() == '+' || digits.front() == '-') {
            digits.remove_prefix(1);
        }
        bool point = false;
        bool saw_digit = false;
        for (char byte : digits) {
            if (byte == '.') {
                require(!point);
                point = true;
            } else {
                require(digit(byte));
                saw_digit = true;
            }
        }
        require(saw_digit);

        if (token != digits || point || token.size() > 5 || token.front() == '0') {
            return;
        }
        auto after_number = rest_;
        if (next() == "0" && next() == "R") {
            std::size_t object = 0;
            for (char byte : token) {
                object = 10 * object + (byte - '0');
            }
            require(object <= object_count_);
        } else {
            rest_ = after_number;
        }
    }

    std::string_view rest_;
    std::size_t& work_;
    std::size_t object_count_;
    NativeLayout::Cancelled const& cancelled_;
};

void check_object_range(
    std::string_view source, ObjectLayout const& object, std::size_t end,
    std::size_t& work, std::size_t object_count, NativeLayout::Cancelled const& cancelled)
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
        require(payload.offset > object.offset && payload.offset < end && payload.length < end - payload.offset);
        auto tail = StreamDictionary(body, work, object_count, cancelled).payload(payload.length);
        require(end - tail.size() == payload.offset && payload.length < tail.size());
        auto suffix = tail.substr(payload.length);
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
        expected.body_offset == header_end(source, expected.version_minor) &&
        expected.body_offset < expected.xref_offset &&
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
    require(source.substr(expected.body_offset, physical.front()->offset - expected.body_offset)
                .find_first_not_of(layout_space) == std::string_view::npos);
    auto work = std::min(max_value_work, scope.remaining_value_work);
    for (std::size_t i = 0; i < physical.size(); ++i) {
        require(!cancelled());
        auto end = i + 1 < physical.size() ? physical[i + 1]->offset : expected.xref_offset;
        check_object_range(source, *physical[i], end, work, physical.size(), cancelled);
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

NativeLayout::NativeLayout(std::string source):
    source_(std::move(source)),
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
        return open_owned(std::string(source), expected, scope, cancelled);
    } catch (...) {
        return nullptr;
    }
}

std::unique_ptr<NativeLayout> NativeLayout::open_owned(
    std::string source,
    LayoutExpectations const& expected,
    LayoutScope const& scope,
    Cancelled const& cancelled)
{
    require(QPDF::QPDFVersion() == qpdf_version);
    check_layout(source, expected, scope, cancelled);
    require(!cancelled());
    auto result = std::unique_ptr<NativeLayout>(new NativeLayout(std::move(source)));
    require(!cancelled());
    result->pdf_.processMemoryFile("private", result->source_.data(), result->source_.size());
    result->compare(expected, cancelled);
    result->check_clean(cancelled);
    return result;
}

} // namespace opencharter::signing
