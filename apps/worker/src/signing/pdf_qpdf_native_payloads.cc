// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_payloads.hh"

#include <qpdf/QPDFCryptoProvider.hh>
#include <zlib.h>

#include <algorithm>
#include <cstring>

namespace opencharter::signing {
namespace {

constexpr std::size_t mib = 1024 * 1024;
constexpr std::size_t input_chunk = 1024;
constexpr std::size_t max_output_chunks = 32'768;
constexpr std::size_t max_stream_work = 40 * mib;
constexpr std::size_t max_document_work = 80 * mib;
constexpr std::size_t max_set_work = 160 * mib;

using Checkpoint = std::function<void()>;

struct Rejected {};

void require(bool condition)
{
    if (!condition) {
        throw Rejected{};
    }
}

void debit(std::size_t& remaining, std::size_t amount)
{
    require(amount <= remaining);
    remaining -= amount;
}

class RawBytes final: public Pipeline
{
  public:
    RawBytes(std::string_view span, Checkpoint const& checkpoint):
        Pipeline("private raw bytes", nullptr), left_(span), checkpoint_(checkpoint),
        writes_(std::max(std::size_t{1}, (span.size() + input_chunk - 1) / input_chunk))
    {
    }

    void write(unsigned char const* data, std::size_t size) override
    {
        checkpoint_();
        require(!finished_ && size <= left_.size());
        debit(writes_, 1);
        if (size) {
            require(std::memcmp(left_.data(), data, size) == 0);
            left_.remove_prefix(size);
        }
    }

    void finish() override
    {
        checkpoint_();
        require(!finished_ && left_.empty());
        finished_ = true;
    }

    bool complete() const { return finished_; }

  private:
    std::string_view left_;
    Checkpoint const& checkpoint_;
    std::size_t writes_;
    bool finished_ = false;
};

class DecodedBytes final: public Pipeline
{
  public:
    DecodedBytes(
        std::size_t limit, std::optional<std::string_view> plain, Checkpoint const& checkpoint,
        ContentScan* scan = nullptr):
        Pipeline("private decoded bytes", nullptr), limit_(limit), plain_(plain), checkpoint_(checkpoint),
        scan_(scan)
    {
        checkpoint_();
        hash_ = QPDFCryptoProvider::getImpl();
        hash_->SHA2_init(256);
    }

    void write(unsigned char const* data, std::size_t size) override
    {
        checkpoint_();
        require(!finished_ && size <= available());
        debit(writes_, 1);
        if (plain_ && size) {
            require(std::memcmp(plain_->data() + size_, data, size) == 0);
        }
        if (size) {
            hash_->SHA2_update(data, size);
            if (scan_) {
                scan_->write(data, size);
                checkpoint_();
            }
        }
        size_ += size;
    }

    void finish() override
    {
        checkpoint_();
        require(!finished_ && size_ == limit_);
        hash_->SHA2_finalize();
        finished_ = true;
    }

    FrameDigest digest() const
    {
        checkpoint_();
        require(finished_);
        auto bytes = hash_->SHA2_digest();
        FrameDigest result{};
        require(bytes.size() == result.size());
        std::memcpy(result.data(), bytes.data(), result.size());
        return result;
    }

    std::size_t available() const { return limit_ - size_; }
    std::size_t size() const { return size_; }

  private:
    std::size_t limit_;
    std::optional<std::string_view> plain_;
    Checkpoint const& checkpoint_;
    ContentScan* scan_;
    std::shared_ptr<QPDFCryptoImpl> hash_;
    std::size_t size_ = 0;
    std::size_t writes_ = max_output_chunks;
    bool finished_ = false;
};

class Inflate
{
  public:
    Inflate() { require(inflateInit(&state) == Z_OK); }
    ~Inflate() { inflateEnd(&state); }
    Inflate(Inflate const&) = delete;
    Inflate& operator=(Inflate const&) = delete;

    z_stream state{};
};

FrameDigest strict_flate(
    std::string_view raw, std::size_t decoded, Checkpoint const& checkpoint)
{
    checkpoint();
    require(raw.size() >= 6);
    auto cmf = static_cast<unsigned char>(raw[0]);
    auto flg = static_cast<unsigned char>(raw[1]);
    require(cmf == 0x78 && (flg & 0x20) == 0 && (256 * cmf + flg) % 31 == 0);

    // Use the same qualified zlib as qpdf. Its RFC 1950 mode checks Adler-32.
    // One extra output byte detects excess even when the exact cap is zero.
    DecodedBytes measured(decoded, std::nullopt, checkpoint);
    checkpoint();
    Inflate decoder;
    auto& state = decoder.state;
    std::array<unsigned char, 16 * 1024> output{};
    while (true) {
        checkpoint();
        if (state.avail_in == 0 && !raw.empty()) {
            auto count = std::min(raw.size(), input_chunk);
            state.next_in = reinterpret_cast<z_const Bytef*>(const_cast<char*>(raw.data()));
            state.avail_in = static_cast<uInt>(count);
            raw.remove_prefix(count);
        }
        checkpoint();
        auto capacity = std::min(output.size(), measured.available() + 1);
        state.next_out = output.data();
        state.avail_out = static_cast<uInt>(capacity);
        auto before = state.avail_in;
        auto status = inflate(&state, Z_NO_FLUSH);
        auto size = capacity - state.avail_out;
        checkpoint();
        require(status == Z_STREAM_END || (status == Z_OK && (size || state.avail_in < before)));
        if (size) {
            measured.write(output.data(), size);
        }
        if (status == Z_STREAM_END) {
            require(raw.empty() && state.avail_in == 0);
            measured.finish();
            return measured.digest();
        }
    }
}

bool is_flate(QPDFObjectHandle const& stream, bool projected, Checkpoint const& checkpoint)
{
    checkpoint();
    auto dict = stream.getDict();
    require(!dict.hasKey("/DecodeParms") && !dict.hasKey("/DP"));
    auto filter = dict.getKey("/Filter");
    require(filter.getObjGen() == QPDFObjGen());
    if (!projected) {
        require(filter.isDirectNull());
        return false;
    }
    if (filter.isArray()) {
        require(filter.getArrayNItems() == 1);
        filter = filter.getArrayItem(0);
    }
    require(filter.getObjGen() == QPDFObjGen() && filter.isName() && filter.getName() == "/FlateDecode");
    return true;
}

MeasuredStream measure(
    QPDFObjectHandle& stream, std::string_view raw, FrameStream const& expected,
    OriginalImage const* image, bool flate, std::size_t& syntax_tokens, std::size_t& syntax_operators,
    Checkpoint const& checkpoint)
{
    checkpoint();
    auto id = stream.getObjGen();
    auto width = image ? image->width : std::uint16_t{0};
    auto height = image ? image->height : std::uint16_t{0};
    auto role = image ? StreamRole::rgb : StreamRole::contents;
    require(id == QPDFObjGen(expected.object, 0) && stream.isStream() && !stream.isDataModified() &&
            role == expected.role && width == expected.width && height == expected.height);
    auto pixels = std::size_t{width} * height;
    require(!image || (width && height && pixels <= 16 * mib / 3 && stream.isSameObjectAs(image->stream) &&
                       expected.decoded_length == 3 * pixels));
    require(flate ? raw.size() >= 6 : raw.size() == expected.decoded_length);

    auto dictionary = stream.getDict();
    verify_raw_stream_bytes(stream, raw, checkpoint);

    auto strict = flate ? strict_flate(raw, expected.decoded_length, checkpoint) : expected.digest;
    require(strict == expected.digest);
    ContentScan scan(syntax_tokens, syntax_operators);
    DecodedBytes decoded(expected.decoded_length, flate ? std::nullopt : std::optional{raw}, checkpoint,
                         !image && expected.decoded_length <= syntax_page_bytes ? &scan : nullptr);
    bool attempted = false;
    checkpoint();
    require(stream.pipeStreamData(&decoded, &attempted, 0, qpdf_dl_generalized, false, false));
    checkpoint();
    require(attempted);
    auto digest = decoded.digest();
    require(digest == strict && stream.getDict().isSameObjectAs(dictionary));
    checkpoint();
    auto lexemes = !image && expected.decoded_length <= syntax_page_bytes ? scan.finish() : std::nullopt;
    return {{id.getObj(), role, raw.size(), decoded.size(), width, height, digest}, stream, dictionary,
            std::move(lexemes)};
}

} // namespace

void verify_raw_stream_bytes(
    QPDFObjectHandle& stream, std::string_view raw, std::function<void()> const& checkpoint)
{
    RawBytes compared(raw, checkpoint);
    bool attempted = false;
    checkpoint();
    require(stream.pipeStreamData(&compared, &attempted, 0, qpdf_dl_none, false, false));
    checkpoint();
    // qpdf 12.4.4 marks an empty unfiltered stream filterable in either mode.
    require(attempted == raw.empty() && compared.complete());
}

std::unique_ptr<NativePayloads> NativePayloads::check(
    std::unique_ptr<NativeResources> resources, NativeLayout::Cancelled const& cancelled) noexcept
{
    try {
        require(resources && !cancelled());
        auto const& frame = resources->pages().frame();
        auto const& projection = frame.projection();
        auto& native = *projection.native_;
        Checkpoint checkpoint = [&] {
            require(!cancelled());
            native.check_clean([] { return false; });
        };

        checkpoint();
        require(std::string_view(zlibVersion()) == ZLIB_VERSION);

        // T164 reserved unique stream counts and bytes. Every measured stream
        // must match both reserved lengths exactly. Charge T50 work once per
        // object, unique stream setup, logical input chunk and serialized or
        // decoded byte. The strict and qpdf passes share that reservation.
        auto const& layout = projection.layout().objects;
        auto const& expected = frame.facts().streams;
        auto remaining = resources->remaining();
        require(remaining.stream_work <= max_set_work);
        auto document_work = std::min(max_document_work, remaining.stream_work);
        auto entering_work = document_work;
        auto source = projection.source();
        require(source.size() <= 8 * mib && expected.size() <= 2048);
        debit(document_work, layout.size());

        checkpoint();
        auto result = std::unique_ptr<NativePayloads>(new NativePayloads(std::move(resources)));
        result->streams_.reserve(expected.size());
        auto syntax_tokens = syntax_document_callbacks;
        auto syntax_operators = syntax_document_operators;
        for (auto const& claim : expected) {
            checkpoint();
            auto const& object = layout.at(claim.object - 1);
            require(object.number == claim.object && object.generation == 0 && object.payload);
            auto span = *object.payload;
            require(span.offset <= source.size() && span.length <= source.size() - span.offset &&
                    span.length == claim.raw_length && span.length <= 8 * mib &&
                    claim.decoded_length <= 16 * mib);
            auto chunks = (span.length + input_chunk - 1) / input_chunk;
            auto work = 1 + span.length + chunks + 2 * claim.decoded_length;
            require(work <= max_stream_work);
            debit(document_work, work);

            checkpoint();
            auto raw = source.substr(span.offset, span.length);
            auto stream = native.pdf_.getObject(object.number, object.generation);
            require(stream.getOwningQPDF() == &native.pdf_ && stream.isStream());
            auto const& shape = projection.values().at(claim.object - 1);
            // T157 retains the decoded key octets without qpdf's leading slash.
            bool projected_filter = std::find(shape.keys.begin(), shape.keys.end(), "Filter") != shape.keys.end();
            auto flate = is_flate(stream, projected_filter, checkpoint);
            auto const& images = result->resources().images();
            auto image = images.find(claim.object);
            result->streams_.push_back(measure(
                stream, raw, claim, image == images.end() ? nullptr : &image->second, flate,
                syntax_tokens, syntax_operators, checkpoint));
        }
        checkpoint();
        remaining.stream_work -= entering_work - document_work;
        result->remaining_ = remaining;
        return result;
    } catch (...) {
        return nullptr;
    }
}

} // namespace opencharter::signing
