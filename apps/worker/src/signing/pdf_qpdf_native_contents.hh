// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include "pdf_qpdf_native_payloads.hh"

namespace opencharter::signing {

struct NativePageContents
{
    int object;
    std::size_t decoded_bytes;
    std::size_t joined_bytes_bound;
};

// The syntax stage receives the same owner, the original ordered page facts
// and the measured lengths. The joined bound includes possible qpdf separators.
class NativeContents
{
  public:
    // Partial T170 agreement for the synthetic controls.
    static std::unique_ptr<NativeContents> check(
        std::unique_ptr<NativePayloads> payloads, NativeLayout::Cancelled const& cancelled) noexcept;

    // Runs all agreement stages and consumes the owner before returning the
    // remaining set balance. A successful slot is provisional.
    static std::optional<FrameBudget> qualify(
        std::unique_ptr<NativePayloads> payloads, NativeLayout::Cancelled const& cancelled) noexcept;

    NativePayloads const& payloads() const { return *payloads_; }
    std::vector<NativePageContents> const& pages() const { return pages_; }
    FrameBudget const& remaining() const { return remaining_; }

  private:
    static std::unique_ptr<NativeContents> check_slot(
        std::unique_ptr<NativePayloads> payloads, NativeLayout::Cancelled const& cancelled,
        bool syntax) noexcept;

    explicit NativeContents(std::unique_ptr<NativePayloads> payloads): payloads_(std::move(payloads)) {}

    std::unique_ptr<NativePayloads> payloads_;
    std::vector<NativePageContents> pages_;
    FrameBudget remaining_;
};

} // namespace opencharter::signing
