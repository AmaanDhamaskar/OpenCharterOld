// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <qpdf/QPDF.hh>

#include <cstddef>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace opencharter::signing {

enum class ObjectKind { null_value, boolean, integer, real, string, name, array, dictionary, stream };

struct ByteRange
{
    std::size_t offset;
    std::size_t length;
};

struct ObjectLayout
{
    int number;
    int generation;
    std::size_t offset;
    ObjectKind kind;
    std::optional<ByteRange> payload;
};

// Facts from the private T139 preflight for these exact bytes. /ID evidence
// describes the presence and shape of the value. Direct string bytes come later.
struct LayoutExpectations
{
    int ordinal;
    int document_count;
    std::size_t source_size;
    char version_minor;
    std::size_t body_offset;
    std::size_t xref_offset;
    std::size_t footer_offset;
    int root;
    std::optional<int> info;
    bool has_id;
    std::vector<ObjectLayout> objects;
};

struct LayoutScope
{
    int ordinal;
    int document_count;
    std::size_t remaining_source_bytes;
    std::size_t remaining_value_work = 100'000;
};

// Private to the isolated native inspector. A live instance retains the original
// parser tree for subsequent agreement checks. A null result carries no details.
class NativeLayout
{
  public:
    using Cancelled = std::function<bool()>;

    static std::unique_ptr<NativeLayout> open(
        std::string_view source,
        LayoutExpectations const& expected,
        LayoutScope const& scope,
        Cancelled const& cancelled) noexcept;

  private:
    friend class NativeProjection;
    friend class NativePages;
    friend class NativeResources;
    friend class NativePayloads;
    friend class NativeContents;
    class PrivateLog;

    explicit NativeLayout(std::string source);
    static std::unique_ptr<NativeLayout> open_owned(
        std::string source,
        LayoutExpectations const& expected,
        LayoutScope const& scope,
        Cancelled const& cancelled);
    void check_clean(Cancelled const& cancelled) const;
    void compare(LayoutExpectations const& expected, Cancelled const& cancelled);

    // Reverse destruction order keeps the source and private logger alive for
    // qpdf and all handles it owns, including on a failed open.
    std::string const source_;
    std::shared_ptr<PrivateLog> diagnostics_;
    std::shared_ptr<PrivateLog> save_;
    std::shared_ptr<QPDFLogger> logger_;
    QPDF pdf_;
};

} // namespace opencharter::signing
