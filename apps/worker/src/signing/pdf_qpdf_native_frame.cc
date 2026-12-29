// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_frame.hh"

#include <algorithm>
#include <utility>

namespace opencharter::signing {
namespace {

constexpr std::size_t mib = 1024 * 1024;
constexpr std::size_t facts_overhead = 507'948;
constexpr std::size_t max_objects = 16'383;
constexpr std::int64_t max_coordinate = 32'768'000'000;
constexpr std::size_t max_side = 4096;
constexpr FrameBudget document_limits{
    8 * mib, 128, 128'000'000, 2048, 8 * mib, 32 * mib,
    16'000'000, 32'000'000, max_document_content_occurrences, max_document_content_bytes, 32'768,
};

struct Rejected {};

void require(bool condition)
{
    if (!condition) {
        throw Rejected{};
    }
}

class Limits
{
  public:
    explicit Limits(FrameBudget remaining): remaining_(remaining) {}

    std::size_t available(std::size_t FrameBudget::* field) const
    {
        return std::min(document_.*field, remaining_.*field);
    }

    void debit(std::size_t FrameBudget::* field, std::size_t count)
    {
        require(count <= available(field));
        document_.*field -= count;
        remaining_.*field -= count;
    }

    FrameBudget remaining() const { return remaining_; }

  private:
    FrameBudget document_ = document_limits;
    FrameBudget remaining_;
};

class Reader
{
  public:
    explicit Reader(std::string_view data): data_(data) {}

    std::size_t size() const { return data_.size(); }

    std::string_view take(std::size_t count)
    {
        require(count <= size());
        auto result = data_.substr(0, count);
        data_.remove_prefix(count);
        return result;
    }

    std::uint64_t integer(std::size_t size)
    {
        std::uint64_t result = 0;
        for (unsigned char byte : take(size)) {
            result = (result << 8) | byte;
        }
        return result;
    }

    std::uint16_t u16() { return static_cast<std::uint16_t>(integer(2)); }

    FrameDigest digest()
    {
        FrameDigest result;
        auto bytes = take(result.size());
        std::copy(bytes.begin(), bytes.end(), result.begin());
        return result;
    }

    int object(std::size_t maximum, bool allow_inline = false)
    {
        auto number = u16();
        require(u16() == 0 && number <= maximum && (allow_inline || number != 0));
        return number;
    }

    FrameBox box()
    {
        FrameBox result;
        for (auto& coordinate : result) {
            auto bits = integer(8);
            coordinate = bits >> 63 ? -1 - static_cast<std::int64_t>(~bits)
                                    : static_cast<std::int64_t>(bits);
        }
        return result;
    }

  private:
    std::string_view data_;
};

bool byte_less(std::string_view first, std::string_view second)
{
    return std::lexicographical_compare(
        first.begin(), first.end(), second.begin(), second.end(),
        [](unsigned char a, unsigned char b) { return a < b; });
}

void check_box(FrameBox const& box)
{
    require(
        -max_coordinate <= box[0] && box[0] < box[2] && box[2] <= max_coordinate &&
        -max_coordinate <= box[1] && box[1] < box[3] && box[3] <= max_coordinate);
}

std::size_t pixels(FramePage const& page)
{
    auto const& media = page.media;
    auto const& crop = page.crop;
    auto const& visible = page.visible;
    check_box(media);
    check_box(crop);
    check_box(visible);
    require(visible == FrameBox{
        std::max(media[0], crop[0]), std::max(media[1], crop[1]),
        std::min(media[2], crop[2]), std::min(media[3], crop[3]),
    });
    auto rotation = page.rotation;
    require(rotation == 0 || rotation == 90 || rotation == 180 || rotation == 270);
    auto width = (visible[2] - visible[0] + 499'999) / 500'000;
    auto height = (visible[3] - visible[1] + 499'999) / 500'000;
    if (rotation == 90 || rotation == 270) {
        std::swap(width, height);
    }
    require(width == page.pixel_width && height == page.pixel_height);
    require(page.pixel_width <= max_side && page.pixel_height <= max_side);
    auto area = std::size_t{page.pixel_width} * page.pixel_height;
    require(area <= 16'000'000);
    return area;
}

void read_names(
    Reader& reader, FrameFacts& frame, std::size_t count, std::size_t octets,
    NativeLayout::Cancelled const& cancelled)
{
    frame.names.reserve(count);
    std::string_view previous;
    for (std::size_t i = 0; i < count; ++i) {
        require(!cancelled());
        auto length = reader.u16();
        require(length > 0 && length <= 1024 && length <= octets);
        octets -= length;
        auto name = reader.take(length);
        require(byte_less(previous, name) && name.find('\0') == name.npos);
        frame.names.emplace_back(name);
        previous = name;
    }
}

void read_streams(
    Reader& reader, FrameFacts& frame, std::vector<std::size_t>& stream_slots,
    std::size_t count, std::size_t source_bytes, Limits& limits, NativeLayout::Cancelled const& cancelled)
{
    frame.streams.reserve(count);
    int previous = 0;
    for (std::size_t i = 0; i < count; ++i) {
        require(!cancelled());
        auto object = reader.object(frame.objects.size());
        auto role = reader.integer(1);
        auto raw = static_cast<std::size_t>(reader.integer(4));
        auto decoded = static_cast<std::size_t>(reader.integer(4));
        auto width = reader.u16();
        auto height = reader.u16();
        auto digest = reader.digest();
        require(object > previous && object != frame.root && role <= 1);
        require(raw <= source_bytes && decoded <= 16 * mib && (raw || !decoded));
        source_bytes -= raw;
        limits.debit(&FrameBudget::raw_bytes, raw);
        limits.debit(&FrameBudget::decoded_bytes, decoded);
        if (role == 0) {
            require(width == 0 && height == 0);
        } else {
            require(width > 0 && width <= max_side && height > 0 && height <= max_side);
            auto area = std::size_t{width} * height;
            require(decoded == 3 * area);
            limits.debit(&FrameBudget::image_pixels, area);
        }
        frame.streams.push_back({object, static_cast<StreamRole>(role), raw, decoded, width, height, digest});
        stream_slots[object] = frame.streams.size();
        previous = object;
    }
}

class PageReader
{
  public:
    PageReader(
        Reader& reader, FrameFacts& frame, std::vector<std::size_t> const& stream_slots,
        Limits& limits, NativeLayout::Cancelled const& cancelled):
        reader_(reader), frame_(frame), stream_slots_(stream_slots), limits_(limits), cancelled_(cancelled),
        pages_(stream_slots.size()), fonts_(stream_slots.size()), names_(frame.names.size()),
        contents_(frame.streams.size())
    {
        pages_[frame.root] = true;
    }

    void read(std::size_t count)
    {
        frame_.pages.reserve(count);
        for (std::size_t i = 0; i < count; ++i) {
            require(!cancelled_());
            FramePage page{};
            page.object = object();
            require(!pages_[page.object] && !stream_slots_[page.object] && !fonts_[page.object]);
            pages_[page.object] = true;
            page.media = reader_.box();
            page.crop = reader_.box();
            page.visible = reader_.box();
            page.rotation = reader_.u16();
            page.pixel_width = reader_.u16();
            page.pixel_height = reader_.u16();
            auto content_count = std::size_t{reader_.u16()};
            auto font_count = std::size_t{reader_.u16()};
            auto image_count = std::size_t{reader_.u16()};
            limits_.debit(&FrameBudget::pixels, pixels(page));
            limits_.debit(&FrameBudget::content_occurrences, content_count);
            limits_.debit(&FrameBudget::resource_bindings, font_count + image_count);
            require(std::max(font_count, image_count) <= names_.size());
            require(4 * content_count + 7 * font_count + 6 * image_count <= reader_.size());
            contents(page, content_count);
            fonts(page, font_count);
            images(page, image_count);
            frame_.pages.push_back(std::move(page));
        }
        require(std::all_of(names_.begin(), names_.end(), [](bool used) { return used; }));
        for (std::size_t i = 0; i < frame_.streams.size(); ++i) {
            require(!cancelled_());
            require(frame_.streams[i].role != StreamRole::contents || contents_[i]);
        }
    }

  private:
    int object(bool inline_font = false) { return reader_.object(frame_.objects.size(), inline_font); }

    std::size_t stream_slot(StreamRole role)
    {
        auto slot = stream_slots_[object()];
        require(slot > 0 && frame_.streams[slot - 1].role == role);
        return slot - 1;
    }

    std::uint16_t name(int& previous)
    {
        auto index = reader_.u16();
        require(previous < index && index < names_.size());
        names_[index] = true;
        previous = index;
        return index;
    }

    void contents(FramePage& page, std::size_t count)
    {
        for (std::size_t i = 0; i < count; ++i) {
            require(!cancelled_());
            auto slot = stream_slot(StreamRole::contents);
            auto const& stream = frame_.streams[slot];
            limits_.debit(&FrameBudget::content_bytes, stream.decoded_length);
            page.contents.push_back(stream.object);
            contents_[slot] = true;
        }
    }

    void fonts(FramePage& page, std::size_t count)
    {
        int previous = -1;
        for (std::size_t i = 0; i < count; ++i) {
            require(!cancelled_());
            auto index = name(previous);
            auto id = object(true);
            auto base = reader_.integer(1);
            require(base >= 1 && base <= 3 && !pages_[id] && !stream_slots_[id]);
            if (id) {
                require(!fonts_[id] || fonts_[id] == base);
                fonts_[id] = static_cast<unsigned char>(base);
            }
            page.fonts.push_back({index, id, static_cast<BaseFont>(base)});
        }
    }

    void images(FramePage& page, std::size_t count)
    {
        int previous = -1;
        for (std::size_t i = 0; i < count; ++i) {
            require(!cancelled_());
            auto index = name(previous);
            auto const& stream = frame_.streams[stream_slot(StreamRole::rgb)];
            limits_.debit(&FrameBudget::mapped_pixels, std::size_t{stream.width} * stream.height);
            page.images.push_back({index, stream.object});
        }
    }

    Reader& reader_;
    FrameFacts& frame_;
    std::vector<std::size_t> const& stream_slots_;
    Limits& limits_;
    NativeLayout::Cancelled const& cancelled_;
    std::vector<bool> pages_;
    std::vector<unsigned char> fonts_;
    std::vector<bool> names_;
    std::vector<bool> contents_;
};

std::string_view read_frame(
    std::string_view bytes, FrameScope const& scope, FrameFacts& frame,
    NativeLayout::Cancelled const& cancelled)
{
    auto const& expected = scope.projection;
    require(!cancelled() && expected.ordinal >= 0 && expected.ordinal < expected.document_count &&
            expected.document_count <= 8);
    Limits limits(scope.remaining);
    Reader header(bytes);
    require(header.take(8) == std::string_view("OCPDFIN\0", 8) && header.u16() == 1 && header.u16() == 0);
    auto facts_size = static_cast<std::size_t>(header.integer(4));
    auto source_size = static_cast<std::size_t>(header.integer(4));
    require(source_size > 0 && source_size == expected.source_size);
    limits.debit(&FrameBudget::source_bytes, source_size);
    require(facts_size >= 48 && facts_size <= source_size + facts_overhead);
    Reader reader(header.take(facts_size));
    auto source = header.take(source_size);
    require(header.size() == 0);

    frame.ordinal = reader.u16();
    frame.document_count = reader.u16();
    frame.source_digest = reader.digest();
    require(frame.ordinal == expected.ordinal && frame.document_count == expected.document_count &&
            frame.source_digest == expected.source_digest);
    auto root = reader.integer(4);
    auto objects = std::size_t{reader.u16()};
    auto names = std::size_t{reader.u16()};
    auto streams = std::size_t{reader.u16()};
    auto pages = std::size_t{reader.u16()};
    require(objects > 0 && objects <= max_objects && pages > 0 && 1 + streams + pages <= objects);
    require(names <= std::min(source_size, limits.available(&FrameBudget::resource_bindings)));
    limits.debit(&FrameBudget::pages, pages);
    limits.debit(&FrameBudget::streams, streams);
    // All counts above are u16 or lower and all record widths are fixed.
    require(4 * objects + 3 * names + 49 * streams + 112 * pages <= reader.size());
    require((root & 0xffff) == 0 && (root >> 16) > 0 && (root >> 16) <= objects);
    frame.root = static_cast<int>(root >> 16);
    frame.objects.reserve(objects);
    for (std::size_t i = 1; i <= objects; ++i) {
        require(!cancelled());
        require(reader.integer(4) == i << 16);
        frame.objects.push_back(static_cast<int>(i));
    }
    read_names(reader, frame, names, source_size, cancelled);
    std::vector<std::size_t> stream_slots(objects + 1);
    read_streams(reader, frame, stream_slots, streams, source_size, limits, cancelled);
    PageReader(reader, frame, stream_slots, limits, cancelled).read(pages);
    require(reader.size() == 0);
    frame.remaining = limits.remaining();
    return source;
}

void check_layout(
    FrameFacts const& frame, LayoutExpectations const& layout, NativeLayout::Cancelled const& cancelled)
{
    require(frame.root == layout.root && frame.objects.size() == layout.objects.size());
    std::size_t stream = 0;
    for (std::size_t i = 0; i < frame.objects.size(); ++i) {
        require(!cancelled());
        auto const& object = layout.objects[i];
        require(frame.objects[i] == object.number && object.generation == 0);
        if (object.payload) {
            require(stream < frame.streams.size() && frame.streams[stream].object == object.number &&
                    frame.streams[stream].raw_length == object.payload->length);
            ++stream;
        }
    }
    require(stream == frame.streams.size() && !cancelled());
}

} // namespace

std::unique_ptr<NativeFrame> NativeFrame::open(
    std::string_view frame, std::string_view projection, FrameScope const& scope,
    NativeLayout::Cancelled const& cancelled) noexcept
{
    try {
        auto result = std::unique_ptr<NativeFrame>(new NativeFrame());
        result->entering_ = scope.remaining;
        auto source = read_frame(frame, scope, result->facts_, cancelled);
        result->projection_ = NativeProjection::read(projection, scope.projection, cancelled);
        check_layout(result->facts_, result->projection_->layout(), cancelled);
        result->projection_->open_native(std::string(source), scope.projection, cancelled);
        return result;
    } catch (...) {
        return nullptr;
    }
}

} // namespace opencharter::signing
