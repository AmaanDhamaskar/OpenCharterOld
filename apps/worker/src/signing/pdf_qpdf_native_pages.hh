// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include "pdf_qpdf_native_frame.hh"

#include <map>

namespace opencharter::signing {

struct OriginalPageNode
{
    QPDFObjectHandle object;
    // Preorder snapshots, including overridden declarations and exact links.
    std::map<std::string, QPDFObjectHandle> fields;
};

struct OriginalPage
{
    std::size_t node;
    QPDFObjectHandle media;
    std::optional<QPDFObjectHandle> crop;
    std::optional<QPDFObjectHandle> rotation;
    std::optional<QPDFObjectHandle> resources;
};

// Owns the exact T164 frame and its native tree. Native handles are only valid
// within this owner's lifetime. All facts and handles stay in the sandbox.
class NativePages
{
  public:
    // Consume the frame on either outcome. A helper may have repaired the
    // native document before a warning or a changed fact is detected.
    static std::unique_ptr<NativePages> check(
        std::unique_ptr<NativeFrame> frame, NativeLayout::Cancelled const& cancelled) noexcept;

    NativeFrame const& frame() const { return *frame_; }
    std::vector<OriginalPageNode> const& nodes() const { return nodes_; }
    std::vector<OriginalPage> const& pages() const { return pages_; }

  private:
    explicit NativePages(std::unique_ptr<NativeFrame> frame): frame_(std::move(frame)) {}

    std::unique_ptr<NativeFrame> frame_;
    std::vector<OriginalPageNode> nodes_;
    std::vector<OriginalPage> pages_;
};

} // namespace opencharter::signing
