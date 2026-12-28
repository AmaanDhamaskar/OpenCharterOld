// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_layout.hh"

#include <limits>

namespace {
using namespace opencharter::signing;

struct Fixture
{
    std::string_view source;
    LayoutExpectations layout;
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
        scope_and_limits() && layout_mismatches() && xref_mismatches() && trailer_mismatches() && cancelled_open();
}
