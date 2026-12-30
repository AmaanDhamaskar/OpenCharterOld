// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include "pdf_qpdf_native_frame.hh"

#include <atomic>
#include <chrono>

namespace opencharter::signing {

using NativeSetJobId = std::array<unsigned char, 32>;

inline constexpr std::size_t native_set_max_documents = 8;
inline constexpr ProjectionBudget native_set_projection_limit{
    32 * 1024 * 1024, 36 * 1024 * 1024, 30'000, 4096, 16 * 1024 * 1024, 200'000,
};

struct NativeSetSlot
{
    int ordinal;
    std::size_t source_size;
    FrameDigest source_digest;
};

struct NativeSetDescriptor
{
    NativeSetJobId job_id;
    int document_count;
    std::array<NativeSetSlot, native_set_max_documents> slots;
    std::chrono::steady_clock::time_point deadline;
    FrameBudget frame_limit{};
    ProjectionBudget projection_limit = native_set_projection_limit;
};

struct NativeSetInput
{
    enum class Kind { failure, slot, end };
    Kind kind = Kind::failure;
    std::string_view frame;
    std::string_view projection;
};

// One private, synchronous synthetic qualification job. The trusted pull
// function keeps the current views immutable until the next pull or return
// and checks the supplied cancellation predicate while waiting. The next pull
// releases custody of the previous record before acquiring another. End means
// verified end of both inputs, including any trailing bytes.
class NativeSet
{
  public:
    using Next = std::function<NativeSetInput(NativeLayout::Cancelled const&)>;

    explicit NativeSet(NativeSetDescriptor descriptor): descriptor_(descriptor) {}

    // The first call consumes the job on every outcome. Only complete
    // agreement returns the original job identifier. A concurrent or
    // reentrant call cannot enter the reader or the native pipeline.
    std::optional<NativeSetJobId> qualify(
        Next const& next, NativeLayout::Cancelled const& cancelled) noexcept;

  private:
    NativeSetDescriptor const descriptor_;
    std::atomic_flag started_ = ATOMIC_FLAG_INIT;
};

} // namespace opencharter::signing
