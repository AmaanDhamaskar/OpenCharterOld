// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_set.hh"

#include "pdf_qpdf_native_contents.hh"

#include <algorithm>
#include <utility>

namespace opencharter::signing {
namespace {

constexpr std::size_t source_limit = 8 * 1024 * 1024;

constexpr auto frame_fields = {
    &FrameBudget::source_bytes, &FrameBudget::pages, &FrameBudget::pixels, &FrameBudget::streams,
    &FrameBudget::raw_bytes, &FrameBudget::decoded_bytes, &FrameBudget::image_pixels,
    &FrameBudget::mapped_pixels, &FrameBudget::content_occurrences, &FrameBudget::content_bytes,
    &FrameBudget::resource_bindings, &FrameBudget::resource_work, &FrameBudget::stream_work,
    &FrameBudget::content_separators, &FrameBudget::syntax_callbacks, &FrameBudget::syntax_operators,
    &FrameBudget::syntax_work,
};

constexpr auto projection_fields = {
    &ProjectionBudget::source_bytes, &ProjectionBudget::projection_bytes, &ProjectionBudget::objects,
    &ProjectionBudget::streams, &ProjectionBudget::raw_bytes, &ProjectionBudget::value_work,
};

bool valid_descriptor(NativeSetDescriptor const& descriptor)
{
    if (descriptor.document_count < 1 ||
        descriptor.document_count > static_cast<int>(descriptor.slots.size())) {
        return false;
    }
    constexpr FrameBudget frame_max{};
    if (std::any_of(frame_fields.begin(), frame_fields.end(), [&](auto field) {
            return descriptor.frame_limit.*field > frame_max.*field;
        }) ||
        std::any_of(projection_fields.begin(), projection_fields.end(), [&](auto field) {
            return descriptor.projection_limit.*field > native_set_projection_limit.*field;
        })) {
        return false;
    }
    auto bytes = std::min(descriptor.frame_limit.source_bytes, descriptor.projection_limit.source_bytes);
    for (int i = 0; i < descriptor.document_count; ++i) {
        auto const& slot = descriptor.slots[i];
        if (slot.ordinal != i || slot.source_size == 0 || slot.source_size > std::min(bytes, source_limit)) {
            return false;
        }
        bytes -= slot.source_size;
    }
    return true;
}

} // namespace

std::optional<NativeSetJobId> NativeSet::qualify(
    Next const& next, NativeLayout::Cancelled const& cancelled) noexcept
{
    if (started_.test_and_set() || !next || !cancelled) {
        return std::nullopt;
    }
    try {
        bool interrupted = false;
        auto expired = [&] { return std::chrono::steady_clock::now() >= descriptor_.deadline; };
        NativeLayout::Cancelled checkpoint = [&] {
            interrupted = interrupted || expired() || cancelled() || expired();
            return interrupted;
        };
        if (checkpoint() || !valid_descriptor(descriptor_)) {
            return std::nullopt;
        }

        auto frame_budget = descriptor_.frame_limit;
        auto projection_budget = descriptor_.projection_limit;
        for (int i = 0; i < descriptor_.document_count; ++i) {
            if (checkpoint()) {
                return std::nullopt;
            }
            auto const input = next(checkpoint);
            if (checkpoint() || input.kind != NativeSetInput::Kind::slot) {
                return std::nullopt;
            }

            auto const& expected = descriptor_.slots[i];
            FrameScope scope{
                {expected.ordinal, descriptor_.document_count, expected.source_size,
                 expected.source_digest, projection_budget},
                frame_budget,
            };
            auto frame = NativeFrame::open(input.frame, input.projection, scope, checkpoint);
            if (!frame) {
                return std::nullopt;
            }
            auto remaining_projection = frame->projection().remaining();
            auto pages = NativePages::check(std::move(frame), checkpoint);
            auto resources = NativeResources::check(std::move(pages), checkpoint);
            auto payloads = NativePayloads::check(std::move(resources), checkpoint);
            auto remaining_frame = NativeContents::qualify(std::move(payloads), checkpoint);
            if (!remaining_frame || checkpoint()) {
                return std::nullopt;
            }
            // Syntax consumed the native owner before either balance advances.
            frame_budget = *remaining_frame;
            projection_budget = remaining_projection;
        }
        if (checkpoint()) {
            return std::nullopt;
        }
        auto const end = next(checkpoint);
        if (checkpoint() || end.kind != NativeSetInput::Kind::end ||
            !end.frame.empty() || !end.projection.empty()) {
            return std::nullopt;
        }
        return descriptor_.job_id;
    } catch (...) {
        return std::nullopt;
    }
}

} // namespace opencharter::signing
