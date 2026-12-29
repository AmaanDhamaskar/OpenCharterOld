// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include "pdf_qpdf_native_layout.hh"

#include <array>
#include <cstdint>

namespace opencharter::signing {

enum class ProjectionTag : std::uint8_t
{
    null_value, false_value, true_value, integer, real, name, literal, hex,
    reference, array, dictionary,
};

struct ProjectedValue
{
    ProjectionTag tag;
    std::string octets;
    std::uint32_t identity = 0;
    std::vector<ProjectedValue> children;
    // Dictionary keys correspond to children in serialized order.
    std::vector<std::string> keys;
};

struct ProjectionBudget
{
    std::size_t source_bytes;
    std::size_t projection_bytes;
    std::size_t objects;
    std::size_t streams;
    std::size_t raw_bytes;
    std::size_t value_work;
};

struct ProjectionScope
{
    int ordinal;
    int document_count;
    std::size_t source_size;
    std::array<unsigned char, 32> source_digest;
    ProjectionBudget remaining;
};

// Private to the isolated job. NativeLayout owns the source and original qpdf
// tree. This owner keeps every independent expectation alive alongside it.
class NativeProjection
{
  public:
    static std::unique_ptr<NativeProjection> open(
        std::string_view source,
        std::string_view projection,
        ProjectionScope const& scope,
        NativeLayout::Cancelled const& cancelled) noexcept;

    std::string_view source() const { return native_->source_; }
    ProjectionBudget const& remaining() const { return remaining_; }
    LayoutExpectations const& layout() const { return layout_; }
    ProjectedValue const& trailer() const { return trailer_; }
    std::vector<ProjectedValue> const& values() const { return values_; }

  private:
    friend class NativeFrame;
    friend class NativePages;
    friend class NativeResources;
    friend class NativePayloads;
    friend class NativeContents;

    NativeProjection() = default;
    static std::unique_ptr<NativeProjection> read(
        std::string_view projection,
        ProjectionScope const& scope,
        NativeLayout::Cancelled const& cancelled);
    void open_native(
        std::string source, ProjectionScope const& scope, NativeLayout::Cancelled const& cancelled);

    void verify_values(std::size_t work, NativeLayout::Cancelled const& cancelled) const;

    ProjectionBudget remaining_{};
    LayoutExpectations layout_{};
    ProjectedValue trailer_{};
    std::vector<ProjectedValue> values_;
    std::unique_ptr<NativeLayout> native_;
};

} // namespace opencharter::signing
