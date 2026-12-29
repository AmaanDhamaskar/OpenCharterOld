// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_contents.hh"
#include "pdf_qpdf_native_set.hh"

#include <algorithm>
#include <thread>
#include <tuple>

namespace {
using namespace opencharter::signing;

struct FrameFixture
{
    std::string_view wire;
    std::string_view projection;
    std::string_view source;
    FrameFacts expected;
    FrameBudget usage;
    ProjectionBudget projection_usage;
};

struct FramePatch
{
    std::size_t offset;
    std::size_t length;
    std::string_view replacement;
};

#include "native_frame_fixtures.hh"

struct PageControl
{
    FrameFixture const* fixture;
    bool allowed;
};

#include "native_page_fixtures.hh"

struct ResourceControl
{
    FrameFixture const* fixture;
    bool allowed;
    std::vector<int> images;
};

#include "native_resource_fixtures.hh"
#include "native_payload_fixtures.hh"

constexpr std::size_t mib = 1024 * 1024;
constexpr auto set_projection = native_set_projection_limit;
constexpr auto frame_fields = {
    &FrameBudget::source_bytes, &FrameBudget::pages, &FrameBudget::pixels, &FrameBudget::streams,
    &FrameBudget::raw_bytes, &FrameBudget::decoded_bytes, &FrameBudget::image_pixels,
    &FrameBudget::mapped_pixels, &FrameBudget::content_occurrences, &FrameBudget::content_bytes,
    &FrameBudget::resource_bindings,
};
constexpr auto projection_fields = {
    &ProjectionBudget::source_bytes, &ProjectionBudget::projection_bytes, &ProjectionBudget::objects,
    &ProjectionBudget::streams, &ProjectionBudget::raw_bytes, &ProjectionBudget::value_work,
};
auto const live = [] { return false; };

FrameScope scope_for(
    FrameFixture const& fixture, FrameBudget budget = {}, ProjectionBudget projection = set_projection)
{
    auto const& facts = fixture.expected;
    return {{facts.ordinal, facts.document_count, fixture.source.size(), facts.source_digest, projection}, budget};
}

bool same_stream(FrameStream const& a, FrameStream const& b)
{
    auto fields = [](FrameStream const& stream) {
        return std::tie(
            stream.object, stream.role, stream.raw_length, stream.decoded_length,
            stream.width, stream.height, stream.digest);
    };
    return fields(a) == fields(b);
}

bool same_page(FramePage const& a, FramePage const& b)
{
    auto fields = [](FramePage const& page) {
        return std::tie(page.object, page.media, page.crop, page.visible, page.rotation,
                        page.pixel_width, page.pixel_height, page.contents);
    };
    auto same_font = [](FrameFont const& x, FrameFont const& y) {
        return std::tie(x.name, x.object, x.base) == std::tie(y.name, y.object, y.base);
    };
    auto same_image = [](FrameImage const& x, FrameImage const& y) {
        return std::tie(x.name, x.object) == std::tie(y.name, y.object);
    };
    return fields(a) == fields(b) &&
        std::equal(a.fonts.begin(), a.fonts.end(), b.fonts.begin(), b.fonts.end(), same_font) &&
        std::equal(a.images.begin(), a.images.end(), b.images.begin(), b.images.end(), same_image);
}

bool same_facts(FrameFacts const& a, FrameFacts const& b)
{
    auto fields = [](FrameFacts const& f) {
        return std::tie(f.ordinal, f.document_count, f.source_digest, f.root, f.objects, f.names);
    };
    return fields(a) == fields(b) &&
        std::equal(a.streams.begin(), a.streams.end(), b.streams.begin(), b.streams.end(), same_stream) &&
        std::equal(a.pages.begin(), a.pages.end(), b.pages.begin(), b.pages.end(), same_page);
}

bool agrees_with_t99()
{
    FrameBudget frame_budget;
    auto projection_budget = set_projection;
    for (auto fixture : {&slot_0, &slot_1}) {
        std::string wire(fixture->wire);
        std::string projected(fixture->projection);
        auto scope = scope_for(*fixture, frame_budget, projection_budget);
        auto result = NativeFrame::open(wire, projected, scope, live);
        // Both caller buffers may be released after opening the native owner.
        wire.assign(wire.size(), '\0');
        projected.assign(projected.size(), '\0');
        if (!result || result->projection().source() != fixture->source ||
            !same_facts(result->facts(), fixture->expected)) {
            return false;
        }
        for (auto field : frame_fields) {
            if (result->facts().remaining.*field != fixture->expected.remaining.*field) {
                return false;
            }
        }
        for (auto field : projection_fields) {
            auto used = fixture->projection_usage.*field;
            if (result->projection().remaining().*field != projection_budget.*field - used) {
                return false;
            }
        }
        frame_budget = result->facts().remaining;
        projection_budget = result->projection().remaining();
    }
    return true;
}

bool denies(std::string_view wire, std::string_view projection, FrameScope const& scope)
{
    return !NativeFrame::open(wire, projection, scope, live);
}

std::string patched(std::string_view wire, FramePatch const& patch)
{
    std::string result(wire);
    result.replace(patch.offset, patch.length, patch.replacement);
    return result;
}

bool rejects_invalid_frames()
{
    auto scope = scope_for(slot_0);
    for (auto const& patch : malformed) {
        if (!denies(patched(slot_0.wire, patch), slot_0.projection, scope)) {
            return false;
        }
    }
    for (std::size_t size : {0, 7, 19, 67, 68}) {
        if (!denies(slot_0.wire.substr(0, size), slot_0.projection, scope)) {
            return false;
        }
    }
    return denies(slot_0.wire, {}, scope) &&
        denies(slot_0.wire, slot_0.projection.substr(0, slot_0.projection.size() - 1), scope) &&
        denies(slot_0.wire, slot_1.projection, scope) &&
        denies(slot_1.wire, slot_0.projection, scope);
}

bool binds_exact_source()
{
    auto alternate = NativeFrame::open(
        changed_source.wire, changed_source.projection, scope_for(changed_source), live);
    if (!alternate || alternate->projection().source() != changed_source.source) {
        return false;
    }

    std::string wire(slot_0.wire);
    wire.replace(wire.size() - slot_0.source.size(), slot_0.source.size(), changed_source.source);
    return denies(wire, slot_0.projection, scope_for(slot_0));
}

bool rejects_conflicting_evidence()
{
    for (auto const& patch : crossed) {
        if (!denies(patched(slot_1.wire, patch), slot_1.projection, scope_for(slot_1))) {
            return false;
        }
    }
    auto scope = scope_for(slot_0);
    --scope.projection.source_size;
    if (!denies(slot_0.wire, slot_0.projection, scope)) {
        return false;
    }
    scope = scope_for(slot_0);
    scope.projection.source_digest[0] ^= 1;
    return denies(slot_0.wire, slot_0.projection, scope);
}

bool charges_independent_limits()
{
    // Exact budgets admit the fixture. Any independent one-unit shortfall
    // must deny it, even when the corresponding other budget has headroom.
    auto exact = scope_for(slot_0, slot_0.usage, slot_0.projection_usage);
    auto result = NativeFrame::open(slot_0.wire, slot_0.projection, exact, live);
    if (!result) {
        return false;
    }
    for (auto field : frame_fields) {
        if (result->facts().remaining.*field != 0) {
            return false;
        }
        auto scope = scope_for(slot_0, slot_0.usage);
        --(scope.remaining.*field);
        if (!denies(slot_0.wire, slot_0.projection, scope)) {
            return false;
        }
    }
    for (auto field : projection_fields) {
        if (result->projection().remaining().*field != 0) {
            return false;
        }
        auto scope = scope_for(slot_0, {}, slot_0.projection_usage);
        --(scope.projection.remaining.*field);
        if (!denies(slot_0.wire, slot_0.projection, scope)) {
            return false;
        }
    }
    return denies(slot_1.wire, slot_1.projection,
                  scope_for(slot_1, result->facts().remaining, result->projection().remaining()));
}

bool cancels_without_a_result()
{
    auto scope = scope_for(slot_0);
    std::size_t checkpoints = 0;
    if (!NativeFrame::open(slot_0.wire, slot_0.projection, scope, [&] {
            ++checkpoints;
            return false;
        })) {
        return false;
    }
    for (auto cut : {std::size_t{1}, checkpoints / 4, checkpoints / 2, checkpoints}) {
        std::size_t calls = 0;
        if (NativeFrame::open(slot_0.wire, slot_0.projection, scope, [&] { return ++calls >= cut; }) ||
            calls != cut) {
            return false;
        }
    }
    return true;
}

std::unique_ptr<NativeFrame> open_frame(FrameFixture const& fixture)
{
    return NativeFrame::open(fixture.wire, fixture.projection, scope_for(fixture), live);
}

bool compare_page_controls()
{
    for (auto const& control : page_controls) {
        auto frame = open_frame(*control.fixture);
        // The T164 stage must accept every geometry and page-tree control.
        // The T165 pass owns the independent semantic decision.
        if (!frame || static_cast<bool>(NativePages::check(std::move(frame), live)) != control.allowed) {
            return false;
        }
    }
    return true;
}

bool compare_admitted_pages()
{
    auto frame = open_frame(slot_0);
    if (!frame) {
        return false;
    }
    auto second = NativeFrame::open(
        slot_1.wire, slot_1.projection,
        scope_for(slot_1, frame->facts().remaining, frame->projection().remaining()), live);
    if (!second || NativePages::check(std::move(second), live)) {
        // T61/T94 independently admit slot 1 with overridden out-of-range
        // MediaBox and inexact CropBox declarations. T165 denies that slot.
        return false;
    }
    auto pages = NativePages::check(std::move(frame), live);
    if (!pages || pages->nodes().size() != 3 || pages->pages().size() != 2) {
        return false;
    }
    auto const& branch = pages->nodes()[0].fields;
    auto const& first = pages->pages()[0];
    auto const& next = pages->pages()[1];
    return pages->nodes()[first.node].object.getObjGen() == QPDFObjGen(8, 0) &&
        pages->nodes()[next.node].object.getObjGen() == QPDFObjGen(3, 0) &&
        first.media.isSameObjectAs(branch.at("/MediaBox")) && next.media.isSameObjectAs(first.media) &&
        first.crop && !next.crop && first.rotation && !next.rotation &&
        first.resources && next.resources && first.resources->isSameObjectAs(branch.at("/Resources")) &&
        next.resources->isSameObjectAs(*first.resources) &&
        pages->nodes()[first.node].fields.at("/Contents").isArray() &&
        pages->nodes()[next.node].fields.at("/Contents").getObjGen() == QPDFObjGen(6, 0);
}

bool preserves_declared_handles()
{
    auto result = NativePages::check(open_frame(declared), live);
    if (!result || result->nodes().size() != 2 || result->pages().size() != 1) {
        return false;
    }
    auto const& page = result->pages()[0];
    auto const& branch = result->nodes()[0].fields;
    auto const& leaf = result->nodes()[page.node].fields;
    return page.media.getObjGen() == QPDFObjGen(4, 0) && page.media.isSameObjectAs(leaf.at("/MediaBox")) &&
        page.crop && page.crop->isSameObjectAs(leaf.at("/CropBox")) && page.rotation &&
        page.rotation->getObjGen() == QPDFObjGen(5, 0) && page.rotation->isSameObjectAs(leaf.at("/Rotate")) &&
        page.resources && page.resources->getObjGen() == QPDFObjGen(6, 0) &&
        page.resources->isSameObjectAs(leaf.at("/Resources")) &&
        !page.media.isSameObjectAs(branch.at("/MediaBox")) && !page.crop->isSameObjectAs(branch.at("/CropBox")) &&
        !page.rotation->isSameObjectAs(branch.at("/Rotate")) &&
        !page.resources->isSameObjectAs(branch.at("/Resources"));
}

bool preserves_inherited_geometry_handles()
{
    // The accepted fixture compares exact visible bounds and upright dimensions
    // in NativePages::check. Also check each retained declaration's identity.
    auto result = NativePages::check(open_frame(inherited_geometry), live);
    if (!result || result->nodes().size() != 4 || result->pages().size() != 1) {
        return false;
    }
    auto const& page = result->pages()[0];
    auto const& nodes = result->nodes();
    auto const& ancestor = nodes[1];
    auto const& leaf = nodes[page.node];
    return ancestor.object.getObjGen() == QPDFObjGen(3, 0) &&
        leaf.object.getObjGen() == QPDFObjGen(5, 0) &&
        page.media.isSameObjectAs(nodes[0].fields.at("/MediaBox")) &&
        page.crop && page.crop->getObjGen() == QPDFObjGen(6, 0) &&
        page.crop->isSameObjectAs(ancestor.fields.at("/CropBox")) &&
        page.rotation && page.rotation->isSameObjectAs(ancestor.fields.at("/Rotate")) &&
        leaf.fields.count("/CropBox") == 0 && leaf.fields.count("/Rotate") == 0;
}

bool cancels_page_agreement()
{
    std::size_t checkpoints = 0;
    if (!NativePages::check(open_frame(declared), [&] { ++checkpoints; return false; })) {
        return false;
    }
    for (auto cut : {std::size_t{1}, checkpoints / 4, checkpoints / 2, checkpoints}) {
        std::size_t calls = 0;
        if (NativePages::check(open_frame(declared), [&] { return ++calls >= cut; }) || calls != cut) {
            return false;
        }
    }
    return true;
}

bool compare_resource_controls()
{
    for (auto const& control : resource_controls) {
        auto pages = NativePages::check(open_frame(*control.fixture), live);
        if (!pages) {
            return false;
        }
        auto resources = NativeResources::check(std::move(pages), live);
        if (static_cast<bool>(resources) != control.allowed) {
            return false;
        }
        if (resources) {
            auto const& images = resources->images();
            if (images.size() != control.images.size()) {
                return false;
            }
            for (auto number : control.images) {
                auto const& image = images.at(number);
                auto const& streams = control.fixture->expected.streams;
                auto expected = std::find_if(streams.begin(), streams.end(),
                    [number](FrameStream const& stream) { return stream.object == number; });
                if (expected == streams.end() || image.stream.getObjGen() != QPDFObjGen(number, 0) ||
                    image.width != expected->width || image.height != expected->height) {
                    return false;
                }
            }
        }
    }
    return true;
}

bool compare_admitted_resources()
{
    // Use the actual T61/T94 fixture at the exact set limit for each measure.
    auto scope = scope_for(slot_0, slot_0.usage, slot_0.projection_usage);
    auto frame = NativeFrame::open(slot_0.wire, slot_0.projection, scope, live);
    auto result = NativeResources::check(NativePages::check(std::move(frame), live), live);
    return result && result->images().size() == 1 &&
        result->images().at(5).stream.getObjGen() == QPDFObjGen(5, 0);
}

bool compare_ordered_resource_work()
{
    FrameBudget frame_budget;
    auto projection_budget = set_projection;
    for (auto fixture : {&alias_work_slot_0, &alias_work_slot_1}) {
        auto scope = scope_for(*fixture, frame_budget, projection_budget);
        auto frame = NativeFrame::open(fixture->wire, fixture->projection, scope, live);
        auto resources = NativeResources::check(NativePages::check(std::move(frame), live), live);
        if (!resources || resources->remaining().resource_work != frame_budget.resource_work - 32'768 ||
            resources->remaining().resource_bindings != frame_budget.resource_bindings) {
            return false;
        }
        frame_budget = resources->remaining();
        projection_budget = resources->pages().frame().projection().remaining();
    }

    auto const& third = alias_work_slot_2;
    auto scope = scope_for(third, frame_budget, projection_budget);
    auto frame = NativeFrame::open(third.wire, third.projection, scope, live);
    auto pages = NativePages::check(std::move(frame), live);
    return pages && !NativeResources::check(std::move(pages), live);
}

bool denies_resource_warning()
{
    auto pages = NativePages::check(open_frame(shadowed_image), live);
    if (!pages) {
        return false;
    }
    // A wrong-type read on a known, valid fixture emits only a private qpdf warning.
    pages->nodes().front().object.getKey("/Type").getIntValue();
    return !NativeResources::check(std::move(pages), live);
}

bool cancels_resource_agreement()
{
    auto open_pages = [] { return NativePages::check(open_frame(typed_resource_maps), live); };
    std::size_t checkpoints = 0;
    if (!NativeResources::check(open_pages(), [&] { ++checkpoints; return false; })) {
        return false;
    }
    for (auto cut : {std::size_t{1}, checkpoints / 4, checkpoints / 2, checkpoints}) {
        std::size_t calls = 0;
        if (NativeResources::check(open_pages(), [&] { return ++calls >= cut; }) || calls != cut) {
            return false;
        }
    }
    return true;
}

std::unique_ptr<NativeResources> open_resources(
    FrameFixture const& fixture, FrameBudget budget = {}, ProjectionBudget projection = set_projection)
{
    auto frame = NativeFrame::open(fixture.wire, fixture.projection, scope_for(fixture, budget, projection), live);
    return NativeResources::check(NativePages::check(std::move(frame), live), live);
}

std::size_t stream_work(FrameFixture const& fixture)
{
    auto work = fixture.expected.objects.size();
    for (auto const& stream : fixture.expected.streams) {
        work += 1 + stream.raw_length + (stream.raw_length + 1023) / 1024 + 2 * stream.decoded_length;
    }
    return work;
}

char const* compare_payload_controls()
{
    for (auto fixture : {&mixed_payloads, &empty_flate, &valid_payload_claims, &alias_work_limit}) {
        auto resources = open_resources(*fixture);
        if (!resources) {
            return "payload control resources";
        }
        auto entering = resources->remaining();
        auto result = NativePayloads::check(std::move(resources), live);
        auto const& claims = fixture->expected.streams;
        if (!result || !std::equal(
                result->streams().begin(), result->streams().end(), claims.begin(), claims.end(),
                [](MeasuredStream const& measured, FrameStream const& claim) {
                    return same_stream(measured.facts, claim);
                }) ||
            result->remaining().stream_work != entering.stream_work - stream_work(*fixture) ||
            result->remaining().resource_work != entering.resource_work ||
            result->remaining().streams != entering.streams ||
            result->remaining().raw_bytes != entering.raw_bytes ||
            result->remaining().decoded_bytes != entering.decoded_bytes ||
            result->remaining().content_bytes != entering.content_bytes ||
            result->remaining().image_pixels != entering.image_pixels) {
            return "payload measurements";
        }
    }
    for (auto fixture : {
            &changed_serialized_data, &changed_digest_tail, &crossed_payload_claims, &changed_shadowed_digest,
            &flate_missing_frame, &flate_bad_header, &flate_smaller_history, &flate_preset_dictionary,
            &flate_bad_checksum, &flate_truncated, &flate_trailing, &flate_second_member, &flate_trailing_chunk,
            &flate_output_excess, &flate_output_short, &decoded_stream_overflow,
        }) {
        auto resources = open_resources(*fixture);
        if (!resources) {
            return "payload denial control resources";
        }
        if (NativePayloads::check(std::move(resources), live)) {
            return "payload denial controls";
        }
    }
    return nullptr;
}

bool compare_ordered_payload_work()
{
    // Start with the actual T61/T94 slot and carry its remaining budget to
    // a valid second slot built from the serialized shadowed-image fixture.
    FrameBudget exact;
    exact.stream_work = stream_work(slot_0) + stream_work(ordered_shadowed_slot);
    auto first = NativePayloads::check(open_resources(slot_0, exact), live);
    if (!first || first->streams().size() != 3 || first->remaining().stream_work != stream_work(ordered_shadowed_slot)) {
        return false;
    }
    auto remaining = first->remaining();
    auto projection = first->resources().pages().frame().projection().remaining();
    first.reset();
    auto second = NativePayloads::check(open_resources(ordered_shadowed_slot, remaining, projection), live);
    if (!second || second->streams().size() != 1 || second->remaining().stream_work != 0 ||
        second->resources().images().count(4) != 1) {
        return false;
    }
    second.reset();
    --remaining.stream_work;
    auto final = open_resources(ordered_shadowed_slot, remaining, projection);
    return final && !NativePayloads::check(std::move(final), live);
}

bool compare_ordered_decoded_limits()
{
    // The real T50 byte ceilings admit two 16 MiB streams per document and
    // 64 MiB across both slots. The next valid standalone slot is denied.
    FrameBudget budget;
    auto projection = set_projection;
    for (auto fixture : {&decoded_limit_slot_0, &decoded_limit_slot_1}) {
        auto result = NativePayloads::check(open_resources(*fixture, budget, projection), live);
        if (!result || result->streams().size() != 2 || result->streams()[0].facts.decoded_length != 16 * mib ||
            result->streams()[1].facts.decoded_length != 16 * mib ||
            result->remaining().decoded_bytes != budget.decoded_bytes - 32 * mib) {
            return false;
        }
        budget = result->remaining();
        projection = result->resources().pages().frame().projection().remaining();
    }
    return budget.decoded_bytes == 0 && !open_resources(decoded_limit_slot_2, budget, projection);
}

enum class PipeControl { raw_mismatch, decoded_mismatch, failure, late_warning };

bool denies_pipeline_disagreement()
{
    for (auto control : {
            PipeControl::raw_mismatch, PipeControl::decoded_mismatch, PipeControl::failure, PipeControl::late_warning,
        }) {
        auto resources = open_resources(mixed_payloads);
        if (!resources) {
            return false;
        }
        auto root = resources->pages().nodes().front().object;
        auto stream = root.getOwningQPDF()->getObject(4, 0);
        unsigned calls = 0;
        bool flags = true;
        // Instrument only the private synthetic owner after T169. The valid
        // frame and serialized source remain in place for the independent check.
        stream.replaceStreamData([&](Pipeline* pipe, bool suppress, bool retry) {
            flags = flags && !suppress && !retry;
            ++calls;
            bool wrong = control == PipeControl::raw_mismatch ||
                (control == PipeControl::decoded_mismatch && calls == 2);
            auto bytes = wrong ? "q\nq\n" : "q\nQ\n";
            pipe->write(reinterpret_cast<unsigned char const*>(bytes), 4);
            pipe->finish();
            if (control == PipeControl::late_warning && calls == 2) {
                root.getKey("/Type").getIntValue();
            }
            return control != PipeControl::failure || calls == 1;
        }, {}, {});
        if (NativePayloads::check(std::move(resources), live) || !flags ||
            calls != (control == PipeControl::raw_mismatch ? 1U : 2U)) {
            return false;
        }
    }
    return true;
}

bool cancels_payload_agreement()
{
    std::size_t checkpoints = 0;
    if (!NativePayloads::check(open_resources(mixed_payloads), [&] { ++checkpoints; return false; })) {
        return false;
    }
    for (auto cut : {std::size_t{1}, checkpoints / 4, checkpoints / 2, checkpoints}) {
        std::size_t calls = 0;
        if (NativePayloads::check(open_resources(mixed_payloads), [&] { return ++calls >= cut; }) || calls != cut) {
            return false;
        }
    }
    return true;
}

std::unique_ptr<NativePayloads> open_payloads(
    FrameFixture const& fixture, FrameBudget budget = {}, ProjectionBudget projection = set_projection)
{
    return NativePayloads::check(open_resources(fixture, budget, projection), live);
}

char const* compare_original_contents()
{
    auto payloads = open_payloads(mixed_payloads);
    if (!payloads) {
        return "mixed content measurements";
    }
    auto mixed = NativeContents::check(std::move(payloads), live);
    if (!mixed || mixed->pages().size() != 1 || mixed->pages()[0].decoded_bytes != 8 ||
        mixed->pages()[0].joined_bytes_bound != 10 || mixed->payloads().resources().images().count(7) != 1) {
        return "mixed content agreement";
    }

    payloads = open_payloads(original_content_forms);
    if (!payloads) {
        return "original content measurements";
    }
    auto forms = NativeContents::check(std::move(payloads), live);
    std::vector<std::size_t> const decoded{4, 0, 0, 0, 12, 12, 12};
    std::vector<std::size_t> const joined{4, 0, 0, 0, 14, 14, 14};
    if (!forms || forms->pages().size() != decoded.size() || forms->payloads().resources().images().count(14) != 1) {
        return "original content forms";
    }
    for (std::size_t i = 0; i < forms->pages().size(); ++i) {
        auto const& page = forms->pages()[i];
        if (page.object != original_content_forms.expected.pages[i].object ||
            page.decoded_bytes != decoded[i] || page.joined_bytes_bound != joined[i]) {
            return "original content lengths";
        }
    }
    for (auto fixture : {&crossed_content_order, &crossed_content_repeat, &crossed_content_page}) {
        auto alternate = open_payloads(*fixture);
        if (!alternate || NativeContents::check(std::move(alternate), live)) {
            return "crossed content claims";
        }
    }
    return nullptr;
}

bool compare_admitted_contents()
{
    FrameBudget budget;
    auto projection = set_projection;
    // T165 intentionally rejects the second admitted frame's overridden
    // geometry. Use the qualified shadowed-image fixture as the second slot.
    for (auto fixture : {&slot_0, &ordered_shadowed_slot}) {
        auto payloads = open_payloads(*fixture, budget, projection);
        if (!payloads) {
            return false;
        }
        auto previous = payloads->remaining();
        auto result = NativeContents::check(std::move(payloads), live);
        if (!result || result->pages().size() != fixture->expected.pages.size()) {
            return false;
        }
        auto separators = std::size_t{0};
        for (std::size_t i = 0; i < result->pages().size(); ++i) {
            auto const& expected = fixture->expected.pages[i];
            auto const& measured = result->pages()[i];
            auto decoded = std::size_t{0};
            for (auto object : expected.contents) {
                auto stream = std::find_if(fixture->expected.streams.begin(), fixture->expected.streams.end(),
                    [object](FrameStream const& fact) { return fact.object == object; });
                if (stream == fixture->expected.streams.end()) {
                    return false;
                }
                decoded += stream->decoded_length;
            }
            auto bound = expected.contents.empty() ? 0 : expected.contents.size() - 1;
            if (measured.object != expected.object || measured.decoded_bytes != decoded ||
                measured.joined_bytes_bound != decoded + bound) {
                return false;
            }
            separators += bound;
        }
        budget = result->remaining();
        for (auto field : frame_fields) {
            if (budget.*field != previous.*field) {
                return false;
            }
        }
        if (budget.stream_work != previous.stream_work || budget.resource_work != previous.resource_work ||
            budget.content_separators != previous.content_separators - separators) {
            return false;
        }
        projection = result->payloads().resources().pages().frame().projection().remaining();
    }
    return true;
}

bool compare_content_limits()
{
    // The same 16 MiB measurement is used twice at the 32 MiB document
    // ceiling. T164 charges the occurrences and T170 reserves the separator.
    auto repeated = NativeContents::check(open_payloads(repeated_decode_limit), live);
    if (!repeated || repeated->pages()[0].decoded_bytes != 32 * mib ||
        repeated->pages()[0].joined_bytes_bound != 32 * mib + 1 ||
        repeated->remaining().decoded_bytes != 48 * mib || repeated->remaining().content_bytes != 32 * mib) {
        return false;
    }

    FrameBudget budget;
    budget.content_separators = 4;
    auto projection = set_projection;
    for (auto fixture : {&content_limit_slot_0, &content_limit_slot_1}) {
        auto result = NativeContents::check(open_payloads(*fixture, budget, projection), live);
        if (!result || result->remaining().content_separators != budget.content_separators - 2) {
            return false;
        }
        budget = result->remaining();
        projection = result->payloads().resources().pages().frame().projection().remaining();
    }
    auto overflow = open_payloads(content_limit_slot_2, budget, projection);
    return overflow && !NativeContents::check(std::move(overflow), live);
}

bool denies_content_changes()
{
    auto owner = open_payloads(mixed_payloads);
    auto foreign = open_payloads(mixed_payloads);
    if (!owner || !foreign) {
        return false;
    }
    // Exercise rejection of a measurement from a different native owner even
    // though the stream number and every frame and measurement fact agree.
    auto& measured = const_cast<MeasuredStream&>(owner->streams().front());
    measured.stream = foreign->streams().front().stream;
    if (NativeContents::check(std::move(owner), live)) {
        return false;
    }

    owner = open_payloads(mixed_payloads);
    if (!owner) {
        return false;
    }
    auto& changed = const_cast<MeasuredStream&>(owner->streams().front()).facts;
    ++changed.decoded_length;
    if (NativeContents::check(std::move(owner), live)) {
        return false;
    }

    owner = open_payloads(mixed_payloads);
    if (!owner) {
        return false;
    }
    auto image = owner->resources().images().at(7).stream;
    image.getDict().replaceKey("/Length", QPDFObjectHandle::newInteger(1));
    return !NativeContents::check(std::move(owner), live);
}

bool denies_same_length_payload_replacement()
{
    // Plain content, Flate content and an inherited, fully shadowed image.
    for (int object : {4, 5, 7}) {
        for (bool changed : {false, true}) {
            auto owner = open_payloads(mixed_payloads);
            if (!owner) {
                return false;
            }
            auto const& projection = owner->resources().pages().frame().projection();
            auto const& measured = owner->streams().at(object - 4);
            if (measured.facts.object != object) {
                return false;
            }
            auto const span = projection.layout().objects.at(object - 1).payload.value();
            auto stream = measured.stream;
            auto raw = std::string(projection.source().substr(span.offset, span.length));
            if (changed) {
                if (object == 4) {
                    raw.back() = ' ';
                } else {
                    // A different RFC 1950 compression-level indication
                    // preserves the DEFLATE member, decoded bytes and length.
                    if (raw.size() < 2 || raw[0] != 'x' || raw[1] == '\x01') {
                        return false;
                    }
                    raw[1] = '\x01';
                }
            }
            stream.replaceStreamData(raw, {}, {});
            auto length = stream.getDict().getKey("/Length");
            if (!stream.isSameObjectAs(measured.stream) || stream.isDataModified() ||
                !stream.getDict().isSameObjectAs(measured.dictionary) || !length.isInteger() ||
                length.getIntValue() != static_cast<long long>(measured.facts.raw_length) ||
                static_cast<bool>(NativeContents::check(std::move(owner), live)) == changed) {
                return false;
            }
        }
    }
    return true;
}

bool denies_excess_raw_writes()
{
    auto owner = open_payloads(mixed_payloads);
    if (!owner) {
        return false;
    }
    auto stream = owner->streams().front().stream;
    bool wrote_once = false;
    stream.replaceStreamData([&](Pipeline* pipe) {
        auto bytes = reinterpret_cast<unsigned char const*>("q\nQ\n");
        pipe->write(bytes, 2);
        wrote_once = true;
        pipe->write(bytes + 2, 2);
        pipe->finish();
    }, {}, {});
    // Registering a provider clears /Length. Restore the original value so
    // the adapter reaches the raw pipe's bound with the original dictionary.
    stream.getDict().replaceKey("/Length", QPDFObjectHandle::newInteger(4));
    return !NativeContents::check(std::move(owner), live) && wrote_once;
}

bool cancels_and_rejects_late_warnings()
{
    std::size_t checkpoints = 0;
    if (!NativeContents::check(open_payloads(original_content_forms), [&] { ++checkpoints; return false; })) {
        return false;
    }
    for (auto cut : {std::size_t{1}, checkpoints / 2, checkpoints}) {
        std::size_t calls = 0;
        if (NativeContents::check(open_payloads(original_content_forms), [&] { return ++calls >= cut; }) ||
            calls != cut) {
            return false;
        }
    }
    auto owner = open_payloads(original_content_forms);
    if (!owner) {
        return false;
    }
    auto page = owner->resources().pages().nodes().front().object;
    std::size_t calls = 0;
    auto late_warning = [&] {
        if (++calls == checkpoints) {
            page.getKey("/Type").getIntValue();
        }
        return false;
    };
    return !NativeContents::check(std::move(owner), late_warning) && calls == checkpoints;
}

bool compare_syntax_differential()
{
    for (auto const& item : syntax_cases) {
        auto owner = open_payloads(*item.first);
        if (!owner || static_cast<bool>(NativeContents::qualify(std::move(owner), live)) != item.second) {
            return false;
        }
    }
    auto owner = open_payloads(syntax_ordered);
    if (!owner || !owner->streams().at(1).lexemes) {
        return false;
    }
    auto& lexemes = const_cast<ContentLexemes&>(*owner->streams().at(1).lexemes);
    if (lexemes.tokens.empty()) {
        return false;
    }
    ++lexemes.tokens.front().offset;
    if (NativeContents::qualify(std::move(owner), live)) {
        return false;
    }
    // T170 admits this 32 MiB joined page. The syntax heap cap stops it.
    auto large = open_payloads(repeated_decode_limit);
    return large && !NativeContents::qualify(std::move(large), live);
}

bool compare_ordered_syntax()
{
    auto first = open_payloads(slot_0);
    if (!first) {
        return false;
    }
    auto projection = first->resources().pages().frame().projection().remaining();
    auto admitted = NativeContents::qualify(std::move(first), live);
    if (!admitted || NativeContents::qualify(open_payloads(slot_1, *admitted, projection), live) ||
        !NativeContents::qualify(open_payloads(ordered_shadowed_slot, *admitted, projection), live)) {
        return false;
    }

    FrameBudget budget;
    auto repeated = NativeContents::qualify(open_payloads(original_content_forms), live);
    if (!repeated || repeated->syntax_callbacks != budget.syntax_callbacks - 20 ||
        repeated->syntax_operators != budget.syntax_operators - 20) {
        return false;
    }
    auto owner = open_payloads(content_limit_slot_0, budget);
    if (!owner) {
        return false;
    }
    projection = owner->resources().pages().frame().projection().remaining();
    auto result = NativeContents::qualify(std::move(owner), live);
    if (!result || result->syntax_callbacks != budget.syntax_callbacks - 4 ||
        result->syntax_operators != budget.syntax_operators - 4 || result->syntax_work >= budget.syntax_work) {
        return false;
    }
    auto exact = result.value();
    exact.syntax_callbacks = 4;
    exact.syntax_operators = 4;
    exact.syntax_work = budget.syntax_work - result->syntax_work;
    for (auto limit : {&FrameBudget::syntax_callbacks, &FrameBudget::syntax_operators, &FrameBudget::syntax_work}) {
        auto insufficient = exact;
        --(insufficient.*limit);
        auto later = open_payloads(content_limit_slot_1, insufficient, projection);
        if (!later || NativeContents::qualify(std::move(later), live)) {
            return false;
        }
    }
    auto later = NativeContents::qualify(open_payloads(content_limit_slot_1, exact, projection), live);
    return later && later->syntax_callbacks == 0 && later->syntax_operators == 0 && later->syntax_work == 0;
}

bool cancels_syntax_and_releases_owner()
{
    std::size_t checkpoints = 0;
    auto count = [&] { ++checkpoints; return false; };
    if (!NativeContents::qualify(open_payloads(syntax_ordered), count)) {
        return false;
    }
    for (auto cut : {std::size_t{1}, checkpoints / 2, checkpoints}) {
        std::size_t calls = 0;
        if (NativeContents::qualify(open_payloads(syntax_ordered), [&] { return ++calls >= cut; }) ||
            calls != cut) {
            return false;
        }
    }

    enum class Control { clean, cancel_during_parse, warning_after_parse };
    for (auto control : {Control::clean, Control::cancel_during_parse, Control::warning_after_parse}) {
        auto owner = open_payloads(syntax_ordered);
        if (!owner) {
            return false;
        }
        auto sentinel = std::make_shared<int>();
        std::weak_ptr<int> alive = sentinel;
        auto page = owner->resources().pages().nodes().front().object;
        auto stream = owner->streams().at(1).stream;
        unsigned passes = 0;
        stream.replaceStreamData([sentinel, &passes](Pipeline* pipe) {
            (void)sentinel;
            ++passes;
            unsigned char const bytes[] = {'q', '\n', 'Q', '\n'};
            pipe->write(bytes, sizeof bytes);
            pipe->finish();
        }, {}, {});
        stream.getDict().replaceKey("/Length", QPDFObjectHandle::newInteger(4));
        stream = QPDFObjectHandle();
        sentinel.reset();
        auto interrupt = [&] {
            if (passes == 3 && control == Control::warning_after_parse) {
                page.getKey("/Type").getIntValue();
            }
            return passes == 2 && control == Control::cancel_during_parse;
        };
        auto accepted = NativeContents::qualify(std::move(owner), interrupt);
        auto expected_passes = control == Control::cancel_during_parse ? 2U : 3U;
        if (static_cast<bool>(accepted) != (control == Control::clean) ||
            passes != expected_passes || !alive.expired()) {
            return false;
        }
    }
    return true;
}

NativeSetInput set_input(FrameFixture const& fixture)
{
    return {NativeSetInput::Kind::slot, fixture.wire, fixture.projection};
}

constexpr NativeSetInput end_of_set{NativeSetInput::Kind::end, {}, {}};

NativeSetDescriptor describe_set(std::initializer_list<FrameFixture const*> fixtures)
{
    NativeSetDescriptor descriptor{};
    descriptor.job_id.front() = 42;
    descriptor.job_id.back() = 17;
    descriptor.document_count = static_cast<int>(fixtures.size());
    descriptor.deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    std::size_t i = 0;
    for (auto fixture : fixtures) {
        descriptor.slots.at(i++) = {
            fixture->expected.ordinal, fixture->source.size(), fixture->expected.source_digest,
        };
    }
    return descriptor;
}

NativeSetDescriptor admitted_set_descriptor()
{
    auto descriptor = describe_set({&set_slot_0, &set_slot_1});
    descriptor.slots[0] = set_expected_0;
    descriptor.slots[1] = set_expected_1;
    return descriptor;
}

bool denies_set(
    NativeSetDescriptor const& descriptor, std::initializer_list<NativeSetInput> input,
    std::size_t expected_reads)
{
    NativeSet set(descriptor);
    std::size_t reads = 0;
    auto next = [&](auto const&) {
        auto index = reads++;
        return index < input.size() ? input.begin()[index] : NativeSetInput{};
    };
    return !set.qualify(next, live) && reads == expected_reads &&
        !set.qualify(next, live) && reads == expected_reads;
}

bool qualifies_admitted_set()
{
    auto descriptor = admitted_set_descriptor();
    NativeSet set(descriptor);
    auto const bound_job = descriptor.job_id;
    descriptor.job_id.fill(0);
    descriptor.slots[0] = descriptor.slots[1];
    std::array const input{set_input(set_slot_0), set_input(set_slot_1), end_of_set};
    std::size_t reads = 0;
    bool nested_read = false;
    auto next = [&](auto const&) {
        auto nested = [&](auto const&) {
            nested_read = true;
            return NativeSetInput{};
        };
        if (set.qualify(nested, live)) {
            return NativeSetInput{};
        }
        return input.at(reads++);
    };
    return set.qualify(next, live) == bound_job && reads == input.size() && !nested_read &&
        !set.qualify(next, live) && reads == input.size();
}

bool denies_incomplete_or_crossed_set()
{
    auto const first = set_input(set_slot_0);
    auto const second = set_input(set_slot_1);
    auto const descriptor = admitted_set_descriptor();
    auto bad_count = descriptor;
    bad_count.document_count = 3;
    bad_count.slots[2] = {2, descriptor.slots[1].source_size, descriptor.slots[1].source_digest};
    auto bad_size = descriptor;
    ++bad_size.slots[1].source_size;
    auto skipped = descriptor;
    skipped.slots[1].ordinal = 2;
    auto widened = descriptor;
    ++widened.frame_limit.syntax_work;
    auto crossed_projection = second;
    crossed_projection.projection = first.projection;
    auto extra_byte = end_of_set;
    extra_byte.projection = "0";
    return denies_set(descriptor, {end_of_set, first}, 1) &&
        denies_set(descriptor, {second, first, end_of_set}, 1) &&
        denies_set(descriptor, {first, first, end_of_set}, 2) &&
        denies_set(descriptor, {first, end_of_set, second}, 2) &&
        denies_set(descriptor, {first, NativeSetInput{}, second}, 2) &&
        denies_set(descriptor, {first, second, first, end_of_set}, 3) &&
        denies_set(descriptor, {first, second, extra_byte}, 3) &&
        denies_set(descriptor, {first, crossed_projection, end_of_set}, 2) &&
        denies_set(descriptor, {set_input(changed_source), second, end_of_set}, 1) &&
        denies_set(bad_count, {first, second, end_of_set}, 1) &&
        denies_set(bad_size, {first, second, end_of_set}, 2) &&
        denies_set(skipped, {first, second, end_of_set}, 0) &&
        denies_set(widened, {first, second, end_of_set}, 0);
}

bool denies_late_set_failure()
{
    if (!open_payloads(set_late_warning)) {
        return false;
    }
    for (auto late : {&slot_1, &set_late_warning}) {
        auto const descriptor = describe_set({&set_slot_0, late});
        if (!denies_set(descriptor, {set_input(set_slot_0), set_input(*late), end_of_set}, 2)) {
            return false;
        }
    }
    return true;
}

bool denies_aggregate_set_exhaustion()
{
    auto const all_frame_fields = {
        &FrameBudget::source_bytes, &FrameBudget::pages, &FrameBudget::pixels, &FrameBudget::streams,
        &FrameBudget::raw_bytes, &FrameBudget::decoded_bytes, &FrameBudget::image_pixels, &FrameBudget::mapped_pixels,
        &FrameBudget::content_occurrences, &FrameBudget::content_bytes, &FrameBudget::resource_bindings,
        &FrameBudget::resource_work, &FrameBudget::stream_work, &FrameBudget::content_separators,
        &FrameBudget::syntax_callbacks, &FrameBudget::syntax_operators, &FrameBudget::syntax_work,
    };
    auto check = [&](std::initializer_list<FrameFixture const*> fixtures) {
        auto descriptor = describe_set(fixtures);
        FrameBudget frame;
        auto projection = set_projection;
        auto entering_frame = frame;
        auto entering_projection = projection;
        for (auto fixture : fixtures) {
            entering_frame = frame;
            entering_projection = projection;
            auto payload = open_payloads(*fixture, frame, projection);
            if (!payload) {
                return false;
            }
            projection = payload->resources().pages().frame().projection().remaining();
            auto result = NativeContents::qualify(std::move(payload), live);
            if (!result) {
                return false;
            }
            frame = *result;
        }
        auto slots = fixtures.begin();
        auto first = set_input(*slots[0]);
        auto second = set_input(*slots[1]);
        auto third = fixtures.size() == 3 ? set_input(*slots[2]) : end_of_set;
        auto const input = {first, second, third, end_of_set};

        for (auto field : all_frame_fields) {
            if (frame.*field == entering_frame.*field ||
                entering_frame.*field == descriptor.frame_limit.*field) {
                continue;
            }
            auto constrained = descriptor;
            constrained.frame_limit.*field -= frame.*field + 1;
            auto reads = field == &FrameBudget::source_bytes ? 0 : fixtures.size();
            if (!denies_set(constrained, input, reads)) {
                return false;
            }
        }
        for (auto field : projection_fields) {
            if (projection.*field == entering_projection.*field ||
                entering_projection.*field == descriptor.projection_limit.*field) {
                continue;
            }
            auto constrained = descriptor;
            constrained.projection_limit.*field -= projection.*field + 1;
            auto reads = field == &ProjectionBudget::source_bytes ? 0 : fixtures.size();
            if (!denies_set(constrained, input, reads)) {
                return false;
            }
        }
        return true;
    };
    return check({&set_slot_0, &set_slot_1}) &&
        check({&content_limit_slot_0, &content_limit_slot_1, &content_limit_slot_2});
}

bool cancels_set_and_consumes_job()
{
    auto descriptor = admitted_set_descriptor();
    auto expired = descriptor;
    expired.deadline = std::chrono::steady_clock::now();
    auto const first = set_input(set_slot_0);
    auto const second = set_input(set_slot_1);
    if (!denies_set(expired, {first, second, end_of_set}, 0)) {
        return false;
    }
    for (auto stop_after : {std::size_t{0}, std::size_t{1}, std::size_t{2}, std::size_t{3}}) {
        NativeSet set(descriptor);
        std::array const input{first, second, end_of_set};
        std::size_t reads = 0;
        auto next = [&](auto const&) { return input.at(reads++); };
        auto cancel = [&] { return reads == stop_after; };
        if (set.qualify(next, cancel) || reads != stop_after ||
            set.qualify(next, live) || reads != stop_after) {
            return false;
        }
    }
    NativeSet interrupted(descriptor);
    std::size_t slot_reads = 0;
    std::size_t checks_in_second_slot = 0;
    auto pull = [&](auto const&) { return ++slot_reads == 1 ? first : second; };
    auto during_second_slot = [&] { return slot_reads >= 2 && ++checks_in_second_slot == 10; };
    if (interrupted.qualify(pull, during_second_slot) || slot_reads != 2 ||
        checks_in_second_slot != 10 || interrupted.qualify(pull, live)) {
        return false;
    }
    NativeSet signalled(descriptor);
    bool signal = false;
    bool observed_signal = false;
    std::size_t signalled_reads = 0;
    auto signal_on_read = [&](auto const& checkpoint) {
        if (++signalled_reads == 1) {
            return first;
        }
        if (signalled_reads == 2) {
            signal = true;
            observed_signal = checkpoint();
            signal = false;
            return second;
        }
        return end_of_set;
    };
    if (signalled.qualify(signal_on_read, [&] { return signal; }) || signalled_reads != 2 ||
        !observed_signal || signalled.qualify(signal_on_read, live)) {
        return false;
    }
    auto timed = descriptor;
    timed.deadline = std::chrono::steady_clock::now() + std::chrono::seconds(1);
    NativeSet expiring(timed);
    std::size_t timed_reads = 0;
    bool observed_deadline = false;
    auto slow = [&](auto const& checkpoint) {
        if (++timed_reads == 1) {
            return first;
        }
        if (timed_reads == 2) {
            std::this_thread::sleep_until(timed.deadline);
            observed_deadline = checkpoint();
            return second;
        }
        return end_of_set;
    };
    if (expiring.qualify(slow, live) || timed_reads != 2 ||
        !observed_deadline || expiring.qualify(slow, live)) {
        return false;
    }
    NativeSet set(descriptor);
    unsigned reads = 0;
    auto broken = [&](auto const&) -> NativeSetInput {
        if (++reads == 1) {
            return first;
        }
        throw 1;
    };
    return !set.qualify(broken, live) && !set.qualify(broken, live) && reads == 2;
}

} // namespace

char const* check_native_set()
{
    if (!qualifies_admitted_set()) {
        return "native set admitted agreement";
    }
    if (!denies_incomplete_or_crossed_set() || !denies_late_set_failure()) {
        return "native set input denial";
    }
    if (!denies_aggregate_set_exhaustion()) {
        return "native set aggregate budget";
    }
    if (!cancels_set_and_consumes_job()) {
        return "native set cancellation";
    }
    return nullptr;
}

char const* check_native_syntax()
{
    if (!compare_syntax_differential()) {
        return "native syntax differential";
    }
    if (!compare_ordered_syntax()) {
        return "native syntax ordered budget";
    }
    if (!cancels_syntax_and_releases_owner()) {
        return "native syntax callback controls";
    }
    return nullptr;
}

char const* check_native_contents()
{
    if (auto failure = compare_original_contents()) {
        return failure;
    }
    if (!compare_admitted_contents()) {
        return "admitted content agreement";
    }
    if (!compare_content_limits()) {
        return "ordered content limits";
    }
    if (!denies_content_changes() || !cancels_and_rejects_late_warnings()) {
        return "ordered content denial controls";
    }
    if (!denies_same_length_payload_replacement()) {
        return "ordered content raw payload replacement controls";
    }
    if (!denies_excess_raw_writes()) {
        return "ordered content raw callback bound";
    }
    return nullptr;
}

char const* check_native_payloads()
{
    if (auto failure = compare_payload_controls()) {
        return failure;
    }
    if (!compare_ordered_payload_work()) {
        return "ordered payload work budget";
    }
    if (!compare_ordered_decoded_limits()) {
        return "ordered decoded byte budget";
    }
    if (!denies_pipeline_disagreement()) {
        return "payload pipeline controls";
    }
    if (!cancels_payload_agreement()) {
        return "payload cancellation controls";
    }
    return nullptr;
}

bool check_native_resources()
{
    return compare_resource_controls() && compare_admitted_resources() &&
        compare_ordered_resource_work() && denies_resource_warning() && cancels_resource_agreement();
}

bool check_native_pages()
{
    return compare_page_controls() && compare_admitted_pages() &&
        preserves_declared_handles() && preserves_inherited_geometry_handles() && cancels_page_agreement();
}

bool check_native_frame()
{
    return agrees_with_t99() && rejects_invalid_frames() && binds_exact_source() &&
        rejects_conflicting_evidence() && charges_independent_limits() && cancels_without_a_result();
}
