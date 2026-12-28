// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_projection.hh"

#include <algorithm>
#include <limits>
#include <tuple>
#include <utility>

namespace {
using namespace opencharter::signing;

struct Fixture
{
    std::string_view source;
    LayoutExpectations layout;
    std::string_view projection;
    std::array<unsigned char, 32> digest;
};

#include "native_layout_fixtures.hh"

NativeLayout::Cancelled const running = [] { return false; };

LayoutScope scope_for(Fixture const& fixture)
{
    return {fixture.layout.ordinal, fixture.layout.document_count, fixture.source.size()};
}

bool denies(std::string_view source, LayoutExpectations const& layout)
{
    return !NativeLayout::open(source, layout, {layout.ordinal, layout.document_count, source.size()}, running);
}

// The generator writes a single classic subsection with fixed-width entries.
std::size_t xref_row(Fixture const& fixture, int number)
{
    auto declaration = fixture.source.find('\n', fixture.layout.xref_offset) + 1;
    return fixture.source.find('\n', declaration) + 1 + 20 * number;
}

bool scope_and_limits()
{
    auto scope = scope_for(complete);
    --scope.ordinal;
    if (NativeLayout::open(complete.source, complete.layout, scope, running)) {
        return false;
    }
    scope = scope_for(complete);
    ++scope.document_count;
    if (NativeLayout::open(complete.source, complete.layout, scope, running)) {
        return false;
    }
    scope = scope_for(complete);
    --scope.remaining_source_bytes;
    if (NativeLayout::open(complete.source, complete.layout, scope, running)) {
        return false;
    }
    auto layout = basic.layout;
    std::string const oversized(8 * 1024 * 1024 + 1, ' ');
    layout.source_size = oversized.size();
    if (!denies({}, basic.layout) || !denies(oversized, layout)) {
        return false;
    }
    layout = basic.layout;
    --layout.source_size;
    if (!denies(basic.source, layout)) {
        return false;
    }
    layout = basic.layout;
    layout.objects.resize(16'384);
    return denies(basic.source, layout);
}

bool layout_mismatches()
{
    auto layout = basic.layout;
    layout.objects.pop_back();
    if (!denies(basic.source, layout)) {
        return false;
    }
    layout = basic.layout;
    layout.objects.push_back(layout.objects.back());
    if (!denies(basic.source, layout)) {
        return false;
    }
    layout = basic.layout;
    layout.objects.back().generation = 1;
    if (!denies(basic.source, layout)) {
        return false;
    }
    layout = basic.layout;
    ++layout.objects.back().offset;
    if (!denies(basic.source, layout)) {
        return false;
    }
    layout = complete.layout;
    layout.objects[3].payload->length = std::numeric_limits<std::size_t>::max();
    if (!denies(complete.source, layout)) {
        return false;
    }
    layout = complete.layout;
    layout.objects[3].kind = ObjectKind::dictionary;
    layout.objects[3].payload.reset();
    if (!denies(complete.source, layout)) {
        return false;
    }
    layout = complete.layout;
    layout.objects[8].kind = ObjectKind::null_value;
    return denies(complete.source, layout);
}

bool xref_mismatches()
{
    std::string source(complete.source);
    auto last = xref_row(complete, 13);
    source.replace(last, 10, complete.source.substr(xref_row(complete, 12), 10));
    if (!denies(source, complete.layout)) {
        return false;
    }
    source = complete.source;
    source.replace(last + 11, 5, "00001");
    if (!denies(source, complete.layout)) {
        return false;
    }
    source = complete.source;
    source[xref_row(complete, 6) + 17] = 'f'; // Free row in place of a literal null object.
    return denies(source, complete.layout);
}

bool trailer_mismatches()
{
    auto layout = basic.layout;
    layout.root = 2;
    if (!denies(basic.source, layout)) {
        return false;
    }
    layout = complete.layout;
    layout.info = 2;
    if (!denies(complete.source, layout)) {
        return false;
    }
    layout = complete.layout;
    layout.has_id = false;
    if (!denies(complete.source, layout)) {
        return false;
    }
    layout = basic.layout;
    std::string source(basic.source);
    std::string_view extra = " /Probe null";
    source.insert(source.rfind(">>", layout.footer_offset), extra);
    layout.footer_offset += extra.size();
    layout.source_size += extra.size();
    return denies(source, layout);
}

bool cancelled_open()
{
    auto scope = scope_for(basic);
    if (NativeLayout::open(basic.source, basic.layout, scope, [] { return true; })) {
        return false;
    }
    std::size_t checkpoints = 0;
    auto result = NativeLayout::open(basic.source, basic.layout, scope, [&] {
        ++checkpoints;
        return false;
    });
    std::size_t visited = 0;
    return result && !NativeLayout::open(basic.source, basic.layout, scope, [&] {
        return ++visited == checkpoints;
    }) && visited == checkpoints;
}

ProjectionScope projection_scope(Fixture const& fixture)
{
    return {
        fixture.layout.ordinal, fixture.layout.document_count, fixture.source.size(), fixture.digest,
        {8 * 1024 * 1024, 9 * 1024 * 1024, 16'383, 2048, 8 * 1024 * 1024, 100'000},
    };
}

using Tag = ProjectionTag;

ProjectedValue atom(Tag tag, std::string octets = {})
{
    return {tag, std::move(octets), 0, {}, {}};
}

ProjectedValue ref(std::uint32_t number)
{
    return {Tag::reference, {}, number << 16, {}, {}};
}

ProjectedValue array(std::vector<ProjectedValue> items)
{
    return {Tag::array, {}, 0, std::move(items), {}};
}

ProjectedValue dict(std::vector<std::string> keys, std::vector<ProjectedValue> items)
{
    return {Tag::dictionary, {}, 0, std::move(items), std::move(keys)};
}

bool same_value(ProjectedValue const& lhs, ProjectedValue const& rhs)
{
    return lhs.tag == rhs.tag && lhs.octets == rhs.octets && lhs.identity == rhs.identity &&
        lhs.keys == rhs.keys && lhs.children.size() == rhs.children.size() &&
        std::equal(lhs.children.begin(), lhs.children.end(), rhs.children.begin(), same_value);
}

bool same_layout(LayoutExpectations const& lhs, LayoutExpectations const& rhs)
{
    auto fields = [](LayoutExpectations const& layout) {
        return std::tie(
            layout.ordinal, layout.document_count, layout.source_size, layout.version_minor,
            layout.body_offset, layout.xref_offset, layout.footer_offset, layout.root, layout.info, layout.has_id);
    };
    auto same_object = [](ObjectLayout const& a, ObjectLayout const& b) {
        return std::tie(a.number, a.generation, a.offset, a.kind) == std::tie(b.number, b.generation, b.offset, b.kind) &&
            a.payload.has_value() == b.payload.has_value() &&
            (!a.payload || (a.payload->offset == b.payload->offset && a.payload->length == b.payload->length));
    };
    return fields(lhs) == fields(rhs) && lhs.objects.size() == rhs.objects.size() &&
        std::equal(lhs.objects.begin(), lhs.objects.end(), rhs.objects.begin(), same_object);
}

bool exact_projection()
{
    auto read = [] {
        std::string source(projected.source);
        std::string projection(projected.projection);
        return NativeProjection::open(source, projection, projection_scope(projected), running);
    };
    auto result = read();
    auto plain = NativeProjection::open(basic.source, basic.projection, projection_scope(basic), running);
    if (!result || !plain || !same_layout(result->layout(), projected.layout) || !same_layout(plain->layout(), basic.layout)) {
        return false;
    }
    auto expected_trailer = dict({"Size", "Root", "Info", "ID"}, {
        atom(Tag::integer, "15"), ref(1), ref(5),
        array({atom(Tag::hex, std::string("\x01\xaf\xf0", 3)), atom(Tag::literal, std::string("ID\0\xff", 4))}),
    });
    std::vector<ProjectedValue> expected{
        dict({"Type", "Pages"}, {atom(Tag::name, "Catalog"), ref(2)}),
        dict({"Type", "Kids", "Count", "MediaBox"}, {
            atom(Tag::name, "Pages"), array({ref(3)}), atom(Tag::integer, "1"),
            array({atom(Tag::integer, "0"), atom(Tag::integer, "0"), atom(Tag::integer, "72"), atom(Tag::integer, "72")}),
        }),
        dict({"Type", "Parent", "Contents"}, {atom(Tag::name, "Page"), ref(2), array({ref(4), ref(14)})}),
        dict({"Length"}, {atom(Tag::integer, "4")}),
        dict({"Producer"}, {atom(Tag::literal, "Synthetic")}),
        atom(Tag::null_value),
        array({
            atom(Tag::null_value), atom(Tag::true_value), array({atom(Tag::integer, "+0001"), atom(Tag::real, "-.25")}),
            atom(Tag::hex, std::string("\x0f\xa0", 2)), atom(Tag::name, "A\xff"), array({ref(14)}),
        }),
        atom(Tag::literal, std::string("A\0\xff(B)", 6)),
        atom(Tag::name, "Probe\x80"),
        atom(Tag::integer, "-0001"),
        atom(Tag::real, "+.25"),
        atom(Tag::false_value),
        dict({"A\xff", "B/"}, {array({atom(Tag::false_value), atom(Tag::null_value)}), atom(Tag::null_value)}),
        dict({"Length"}, {atom(Tag::integer, "0")}),
    };
    return same_value(result->trailer(), expected_trailer) && result->values().size() == expected.size() &&
        std::equal(expected.begin(), expected.end(), result->values().begin(), same_value) &&
        !NativeProjection::open(lazy_warning.source, lazy_warning.projection, projection_scope(lazy_warning), running);
}

std::string u32(std::uint32_t value)
{
    return {static_cast<char>(value >> 24), static_cast<char>(value >> 16),
            static_cast<char>(value >> 8), static_cast<char>(value)};
}

std::string token(Tag tag, std::uint32_t field)
{
    return static_cast<char>(tag) + u32(field);
}

bool denies_projection(std::string_view bytes)
{
    return !NativeProjection::open(projected.source, bytes, projection_scope(projected), running);
}

bool denies_with_changes(
    std::size_t start, std::size_t length, std::string_view data, Fixture const& fixture = projected)
{
    if (start == std::string_view::npos || start > fixture.projection.size()) {
        return false;
    }
    std::string bytes(fixture.projection);
    bytes.replace(start, length, data);
    bytes.replace(12, 4, u32(static_cast<std::uint32_t>(bytes.size())));
    return !NativeProjection::open(fixture.source, bytes, projection_scope(fixture), running);
}

bool exact_header_endings()
{
    for (auto fixture : {&crlf_header, &crlf_binary_header}) {
        auto scope = projection_scope(*fixture);
        if (!NativeProjection::open(fixture->source, fixture->projection, scope, running)) {
            return false;
        }

        auto layout = fixture->layout;
        --layout.body_offset; // Between the CR and LF of the last header line.
        std::string projection(fixture->projection);
        projection.replace(57, 4, u32(layout.body_offset));
        if (!denies(fixture->source, layout) ||
            NativeProjection::open(fixture->source, projection, scope, running)) {
            return false;
        }
    }
    return true;
}

bool exact_stream_span()
{
    auto const& fixture = marked_stream;
    auto scope = projection_scope(fixture);
    if (!NativeProjection::open(fixture.source, fixture.projection, scope, running)) {
        return false;
    }
    auto layout = fixture.layout;
    auto& object = layout.objects[3];
    auto const actual = *object.payload;
    auto bytes = fixture.source.substr(actual.offset, actual.length);
    constexpr std::string_view marker = "stream\n";
    auto marker_offset = bytes.find(marker);
    if (marker_offset == std::string_view::npos || marker_offset + marker.size() >= bytes.size()) {
        return false;
    }
    auto skipped = marker_offset + marker.size();
    object.payload = ByteRange{actual.offset + skipped, actual.length - skipped};

    // Keep the projected length internally consistent while changing the span.
    // Its end still meets the original endstream delimiter.
    std::string projection(fixture.projection);
    auto record = projection.find(u32(object.number << 16) + u32(object.offset));
    if (record == std::string::npos) {
        return false;
    }
    auto actual_length = std::to_string(actual.length);
    auto stored_length = token(Tag::integer, actual_length.size()) + actual_length;
    auto field = projection.find("Length" + stored_length, record + 17);
    if (field == std::string::npos) {
        return false;
    }
    auto new_length = std::to_string(object.payload->length);
    projection.replace(field + 6, stored_length.size(), token(Tag::integer, new_length.size()) + new_length);
    projection.replace(record + 9, 8, u32(object.payload->offset) + u32(object.payload->length));
    projection.replace(12, 4, u32(projection.size()));
    if (!denies(fixture.source, layout) || NativeProjection::open(fixture.source, projection, scope, running)) {
        return false;
    }

    std::string source(fixture.source);
    auto declared_length = source.find("/L#65ngth " + actual_length, object.offset);
    if (declared_length == std::string::npos) {
        return false;
    }
    source.replace(declared_length + sizeof("/L#65ngth ") - 1, actual_length.size(), "00");
    return denies(source, fixture.layout) &&
        !NativeLayout::open(fixture.source, fixture.layout, {scope.ordinal, scope.document_count, scope.source_size, 1}, running);
}

bool projection_scope_and_limits()
{
    auto scope = projection_scope(projected);
    auto denies_scope = [&] { return !NativeProjection::open(projected.source, projected.projection, scope, running); };
    scope.ordinal = 0;
    if (!denies_scope()) {
        return false;
    }
    scope = projection_scope(projected);
    ++scope.document_count;
    if (!denies_scope()) {
        return false;
    }
    scope = projection_scope(projected);
    --scope.source_size;
    if (!denies_scope()) {
        return false;
    }
    scope = projection_scope(projected);
    scope.source_digest[3] ^= 1;
    if (!denies_scope()) {
        return false;
    }
    scope = projection_scope(projected);
    std::string changed_source(projected.source);
    changed_source[changed_source.find("Synthetic")] = 's';
    if (NativeProjection::open(changed_source, projected.projection, scope, running)) {
        return false;
    }
    std::array limits{
        &ProjectionBudget::source_bytes, &ProjectionBudget::projection_bytes, &ProjectionBudget::objects,
        &ProjectionBudget::streams, &ProjectionBudget::raw_bytes, &ProjectionBudget::value_work,
    };
    for (auto limit : limits) {
        scope = projection_scope(projected);
        scope.remaining.*limit = 1;
        if (!denies_scope()) {
            return false;
        }
    }
    return denies_projection(std::string(9 * 1024 * 1024 + 1, '\0'));
}

bool malformed_projection()
{
    for (std::size_t cut = 0; cut < projected.projection.size(); ++cut) {
        std::string truncated(projected.projection.substr(0, cut));
        if (cut >= 71) {
            truncated.replace(12, 4, u32(static_cast<std::uint32_t>(cut)));
        }
        if (!denies_projection(truncated)) {
            return false;
        }
    }
    if (!denies_with_changes(projected.projection.size(), 0, "x")) {
        return false;
    }
    for (auto offset : {0u, 9u, 11u, 17u, 19u, 23u, 24u, 56u}) {
        if (!denies_with_changes(offset, 1, "\x7f")) {
            return false;
        }
    }
    auto object = [](std::uint32_t number) {
        return projected.projection.find(u32(number << 16) + u32(projected.layout.objects[number - 1].offset));
    };
    auto array_object = object(7);
    auto stream_object = object(14);
    if (array_object == std::string_view::npos || stream_object == std::string_view::npos) {
        return false;
    }
    for (auto const& change : {
        std::make_tuple(std::size_t{57}, std::size_t{4}, u32(9)),                   // Wrong body start.
        std::make_tuple(std::size_t{69}, std::size_t{2}, u32(16'384).substr(2)),    // Above the object ceiling.
        std::make_tuple(std::size_t{71}, std::size_t{1}, std::string("\xff")),      // Unknown value tag.
        std::make_tuple(std::size_t{80}, std::size_t{1}, std::string("s")),         // Unknown trailer key.
        std::make_tuple(array_object, std::size_t{4}, u32(7 << 16 | 1)), // Nonzero generation.
        std::make_tuple(array_object, std::size_t{4}, u32(6 << 16)),     // Duplicate identity.
        std::make_tuple(array_object + 4, std::size_t{4}, u32(0)),      // Invalid object offset.
        std::make_tuple(array_object + 8, std::size_t{1}, std::string("\x02")), // Invalid stream flag.
        std::make_tuple(array_object + 10, std::size_t{4}, u32(4097)),   // Excessive entry count.
        std::make_tuple(stream_object + 9, std::size_t{4}, u32(0)),     // Invalid payload start.
        std::make_tuple(stream_object + 13, std::size_t{4}, u32(1)),    // Span disagrees with /Length.
    }) {
        if (!denies_with_changes(std::get<0>(change), std::get<1>(change), std::get<2>(change))) {
            return false;
        }
    }

    auto denies_token = [](std::string_view literal, std::string_view replacement) {
        return denies_with_changes(projected.projection.find(literal), literal.size(), replacement);
    };
    if (!denies_token("B/", "A\xff") || !denies_token("Probe\x80", std::string("Probe\0", 6)) ||
        !denies_token("+0001", "++001") || !denies_token("+.25", "0000") ||
        !denies_token(token(Tag::reference, 14 << 16), token(Tag::reference, 15 << 16)) ||
        !denies_token(token(Tag::literal, 6), token(Tag::literal, 65'537)) ||
        !denies_token(token(Tag::hex, 3), token(Tag::hex, 32'769)) ||
        !denies_token(token(Tag::name, 6), token(Tag::name, 1025)) ||
        !denies_token(token(Tag::integer, 5), token(Tag::integer, 65))) {
        return false;
    }

    std::string nested;
    for (int depth = 0; depth < 32; ++depth) {
        nested += token(Tag::array, 1);
    }
    if (!denies_with_changes(array_object + 9, 0, nested)) {
        return false;
    }
    std::string overwork = token(Tag::array, 25);
    for (int block = 0; block < 25; ++block) {
        overwork += token(Tag::array, 4096) + std::string(4096, '\0');
    }
    return denies_with_changes(array_object + 9, 0, overwork);
}

bool agrees_with_native_values()
{
    auto scope = projection_scope(agreement);
    if (!NativeLayout::open(agreement.source, agreement.layout, scope_for(agreement), running) ||
        !NativeProjection::open(agreement.source, agreement.projection, scope, running)) {
        return false;
    }

    if (!NativeLayout::open(referenced_null.source, referenced_null.layout, scope_for(referenced_null), running) ||
        NativeProjection::open(referenced_null.source, referenced_null.projection, projection_scope(referenced_null), running)) {
        return false;
    }

    auto scalar = [](Tag tag, std::string_view octets) {
        return token(tag, static_cast<std::uint32_t>(octets.size())) + std::string(octets);
    };
    std::string const null(1, static_cast<char>(Tag::null_value));
    auto box_entry = u32(4) + "Only" + null;
    auto box = "Box" + token(Tag::dictionary, 1) + box_entry;
    auto first = scalar(Tag::integer, "301");
    auto second = scalar(Tag::integer, "302");
    auto alias = token(Tag::reference, 15 << 16);
    auto cycle = token(Tag::reference, 16 << 16);
    auto final_value = scalar(Tag::integer, "998");
    auto stream_array = "StreamCheck" + token(Tag::array, 2);
    auto changes = std::array{
        // Both IDs must match byte for byte.
        std::pair{scalar(Tag::hex, {"\x01\xaf\xf0", 3}), scalar(Tag::hex, {"\x01\xaf\xf1", 3})},
        std::pair{scalar(Tag::literal, {"ID\0\xff", 4}), scalar(Tag::literal, {"ID\0\xfe", 4})},
        std::pair{scalar(Tag::literal, {"A\0\xff(B)", 6}), scalar(Tag::literal, {"A\0\xfe(B)", 6})},
        std::pair{scalar(Tag::name, "/#\xff"), scalar(Tag::name, "/#\xfe")},
        // Nested stream dictionary key and boolean changes preserve the stream shape.
        std::pair{std::string("Inner\xff"), std::string("Inner\xfe")},
        std::pair{stream_array + static_cast<char>(Tag::true_value),
                  stream_array + static_cast<char>(Tag::false_value)},
        std::pair{box, "Box" + token(Tag::dictionary, 0)},
        std::pair{box, "Box" + token(Tag::dictionary, 2) + box_entry + u32(5) + "Extra" + null},
        std::pair{first + second, second + first},
        std::pair{first, scalar(Tag::real, "301.0")},
        std::pair{scalar(Tag::integer, "+0009223372036854775807"),
                  scalar(Tag::integer, "9223372036854775808")},
        std::pair{scalar(Tag::integer, "-9223372036854775808"),
                  scalar(Tag::integer, "-9223372036854775809")},
        std::pair{scalar(Tag::real, "+000.123456789012345678901234567890"),
                  scalar(Tag::real, "+000.123456789012345678901234567891")},
        std::pair{"Cycle" + cycle, "Cycle" + token(Tag::reference, 14 << 16)},
        std::pair{"Cycle" + cycle, "Cycle" + token(Tag::reference, 16 << 16 | 1)},
        // Keep the sparse array count and replace either a null or a reference.
        std::pair{alias + null + alias, alias + cycle + alias},
        std::pair{alias + null + alias, null + null + alias},
        std::pair{final_value, scalar(Tag::integer, "999")},
    };
    for (auto const& [original, changed] : changes) {
        if (!denies_with_changes(agreement.projection.find(original), original.size(), changed, agreement)) {
            return false;
        }
    }
    return true;
}

bool cancelled_projection()
{
    auto scope = projection_scope(projected);
    auto read = [&](NativeLayout::Cancelled const& cancelled) {
        return NativeProjection::open(projected.source, projected.projection, scope, cancelled);
    };
    std::size_t checkpoints = 0;
    auto complete = read([&] {
        ++checkpoints;
        return false;
    });
    if (!complete || checkpoints < 4) {
        return false;
    }
    for (auto stop : {std::size_t{1}, checkpoints / 4, checkpoints / 2, checkpoints}) {
        std::size_t visited = 0;
        if (read([&] { return ++visited >= stop; }) || visited < stop) {
            return false;
        }
    }
    return true;
}

} // namespace

bool check_native_layout()
{
    auto load_owned = [] {
        std::string source(complete.source);
        return NativeLayout::open(source, complete.layout, scope_for(complete), running);
    };
    auto owned = load_owned();
    if (!owned || !NativeLayout::open(basic.source, basic.layout, scope_for(basic), running)) {
        return false;
    }

    std::string root_warning(basic.source);
    root_warning.replace(root_warning.find("/Catalog"), 8, "/NotRoot");
    return denies(root_warning, basic.layout) && denies(lazy_warning.source, lazy_warning.layout) &&
        scope_and_limits() && layout_mismatches() && xref_mismatches() && trailer_mismatches() && cancelled_open() &&
        exact_projection() && exact_header_endings() && exact_stream_span() &&
        projection_scope_and_limits() && malformed_projection() && agrees_with_native_values() && cancelled_projection();
}
