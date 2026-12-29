// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include "pdf_qpdf_native_projection.hh"

namespace opencharter::signing {

inline constexpr std::size_t max_document_content_occurrences = 8192;
inline constexpr std::size_t max_document_content_bytes = 32 * 1024 * 1024;

// T99 budgets and the T61 work balances. Later stages charge native work
// and separator bounds after NativeFrame reserves the frame's byte and count limits.
struct FrameBudget
{
    std::size_t source_bytes = 32 * 1024 * 1024;
    std::size_t pages = 200;
    std::size_t pixels = 256'000'000;
    std::size_t streams = 4096;
    std::size_t raw_bytes = 16 * 1024 * 1024;
    std::size_t decoded_bytes = 64 * 1024 * 1024;
    std::size_t image_pixels = 32'000'000;
    std::size_t mapped_pixels = 64'000'000;
    std::size_t content_occurrences = 16'384;
    std::size_t content_bytes = 64 * 1024 * 1024;
    std::size_t resource_bindings = 65'536;
    std::size_t resource_work = 65'536;
    std::size_t stream_work = 160 * 1024 * 1024;
    std::size_t content_separators = 16'383;
    std::size_t syntax_callbacks = 1'400'000;
    std::size_t syntax_operators = 200'000;
    std::size_t syntax_work = 256 * 1024 * 1024;
};

struct FrameScope
{
    ProjectionScope projection;
    FrameBudget remaining;
};

using FrameDigest = std::array<unsigned char, 32>;
using FrameBox = std::array<std::int64_t, 4>;

enum class StreamRole : std::uint8_t { contents, rgb };
enum class BaseFont : std::uint8_t { courier = 1, helvetica, times_roman };

struct FrameStream
{
    int object;
    StreamRole role;
    std::size_t raw_length;
    std::size_t decoded_length;
    std::uint16_t width;
    std::uint16_t height;
    FrameDigest digest;
};

struct FrameFont
{
    std::uint16_t name;
    int object; // Zero denotes a page-local inline font.
    BaseFont base;
};

struct FrameImage
{
    std::uint16_t name;
    int object;
};

struct FramePage
{
    int object;
    FrameBox media;
    FrameBox crop;
    FrameBox visible;
    std::uint16_t rotation;
    std::uint16_t pixel_width;
    std::uint16_t pixel_height;
    std::vector<int> contents;
    std::vector<FrameFont> fonts;
    std::vector<FrameImage> images;
};

struct FrameFacts
{
    int ordinal;
    int document_count;
    FrameDigest source_digest;
    int root;
    std::vector<int> objects;
    std::vector<std::string> names; // Decoded octets in unsigned order.
    std::vector<FrameStream> streams;
    std::vector<FramePage> pages;
    FrameBudget remaining;
};

// Private to the current synthetic slot. This binds the T94 expectations to
// the T157 projection and original T158 tree. Frame semantics still require
// independent native comparisons.
class NativeFrame
{
  public:
    // Both input views stay in trusted, immutable custody during this call.
    static std::unique_ptr<NativeFrame> open(
        std::string_view frame,
        std::string_view projection,
        FrameScope const& scope,
        NativeLayout::Cancelled const& cancelled) noexcept;

    FrameFacts const& facts() const { return facts_; }
    NativeProjection const& projection() const { return *projection_; }

  private:
    friend class NativeResources;
    friend class NativeContents;

    NativeFrame() = default;
    FrameBudget entering_;
    FrameFacts facts_{};
    std::unique_ptr<NativeProjection> projection_;
};

} // namespace opencharter::signing
