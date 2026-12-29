// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include "pdf_qpdf_native_resources.hh"
#include "pdf_qpdf_native_syntax.hh"

namespace opencharter::signing {

// Compare with the original source span using the pinned unfiltered qpdf pipeline.
void verify_raw_stream_bytes(
    QPDFObjectHandle& stream, std::string_view raw, std::function<void()> const& checkpoint);

struct MeasuredStream
{
    FrameStream facts;
    QPDFObjectHandle stream;
    QPDFObjectHandle dictionary;
    std::optional<ContentLexemes> lexemes;
};

// This owner keeps the original frame, resource declarations and parser alive.
// The result retains measured metadata and original handles in object number order.
class NativePayloads
{
  public:
    static std::unique_ptr<NativePayloads> check(
        std::unique_ptr<NativeResources> resources, NativeLayout::Cancelled const& cancelled) noexcept;

    NativeResources const& resources() const { return *resources_; }
    std::vector<MeasuredStream> const& streams() const { return streams_; }
    FrameBudget const& remaining() const { return remaining_; }

  private:
    explicit NativePayloads(std::unique_ptr<NativeResources> resources):
        resources_(std::move(resources))
    {
    }

    std::unique_ptr<NativeResources> resources_;
    std::vector<MeasuredStream> streams_;
    FrameBudget remaining_;
};

} // namespace opencharter::signing
