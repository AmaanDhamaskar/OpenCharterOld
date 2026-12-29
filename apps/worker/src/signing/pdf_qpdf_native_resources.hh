// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include "pdf_qpdf_native_pages.hh"

namespace opencharter::signing {

// Retains every declared image, including those in fully replaced dictionaries.
struct OriginalImage
{
    QPDFObjectHandle stream;
    std::uint16_t width;
    std::uint16_t height;
};

// Owns the original native tree after resource and page-binding agreement.
class NativeResources
{
  public:
    static std::unique_ptr<NativeResources> check(
        std::unique_ptr<NativePages> pages, NativeLayout::Cancelled const& cancelled) noexcept;

    NativePages const& pages() const { return *pages_; }
    std::map<int, OriginalImage> const& images() const { return images_; }
    // The next slot uses this budget after the current owner is released.
    FrameBudget const& remaining() const { return remaining_; }

  private:
    explicit NativeResources(std::unique_ptr<NativePages> pages): pages_(std::move(pages)) {}

    std::unique_ptr<NativePages> pages_;
    std::map<int, OriginalImage> images_;
    FrameBudget remaining_;
};

} // namespace opencharter::signing
