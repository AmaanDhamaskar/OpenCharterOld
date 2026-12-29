// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_contents.hh"

#include <qpdf/QPDFPageObjectHelper.hh>

#include <algorithm>
#include <tuple>

namespace opencharter::signing {
namespace {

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

auto fields(FrameStream const& stream)
{
    return std::tie(stream.object, stream.role, stream.raw_length, stream.decoded_length,
                    stream.width, stream.height, stream.digest);
}

class Agreement
{
  public:
    Agreement(QPDF& pdf, NativePayloads const& payloads, Checkpoint const& checkpoint):
        pdf_(pdf), payloads_(payloads), checkpoint_(checkpoint),
        slots_(pages().frame().facts().objects.size() + 1), seen_(slots_.size())
    {
    }

    void index_measurements()
    {
        auto const& frame = pages().frame();
        auto const& claims = frame.facts().streams;
        auto const& measurements = payloads_.streams();
        auto const& images = payloads_.resources().images();
        require(claims.size() == measurements.size());
        std::size_t measured_images = 0;
        for (std::size_t i = 0; i < claims.size(); ++i) {
            checkpoint_();
            auto const& measured = measurements[i];
            auto const& stream = measured.facts;
            require(fields(stream) == fields(claims[i]) && stream.object > 0);
            auto const& layout = frame.projection().layout().objects.at(stream.object - 1);
            require(layout.number == stream.object && layout.generation == 0 && layout.payload &&
                    layout.payload->length == stream.raw_length);
            check_stream(measured);

            auto image = images.find(stream.object);
            require((image != images.end()) == (stream.role == StreamRole::rgb));
            if (image != images.end()) {
                require(measured.stream.isSameObjectAs(image->second.stream) &&
                        stream.width == image->second.width && stream.height == image->second.height);
                ++measured_images;
            }

            auto& slot = slots_.at(stream.object);
            require(!slot);
            slot = &measured;
        }
        require(measured_images == images.size());
    }

    void resolve_pages(FrameBudget const& entering, FrameBudget& remaining,
                       std::vector<NativePageContents>& results)
    {
        auto occurrences = std::min(entering.content_occurrences, max_document_content_occurrences);
        auto bytes = std::min(entering.content_bytes, max_document_content_bytes);
        auto separators = std::min(entering.content_separators, max_document_content_occurrences - 1);
        auto initial_occurrences = occurrences;
        auto initial_bytes = bytes;
        auto initial_separators = separators;

        auto const& expected = pages().frame().facts().pages;
        require(pages().pages().size() == expected.size());
        results.reserve(expected.size());
        for (std::size_t pos = 0; pos < expected.size(); ++pos) {
            checkpoint_();
            auto const& page = expected[pos];
            auto const& node = original_page(pos);
            auto contents = original_contents(node, page.object);
            auto count = page.contents.size();
            debit(occurrences, count);
            if (!contents) {
                require(count == 0);
            } else if (contents->isArray()) {
                auto id = contents->getObjGen();
                if (id != QPDFObjGen()) {
                    require_original(*contents, id);
                }
                require(count <= 4096 && contents->getArrayNItems() == static_cast<int>(count));
            } else {
                require(count == 1 && contents->isStream());
            }

            auto before = bytes;
            for (std::size_t i = 0; i < count; ++i) {
                checkpoint_();
                auto stream = contents->isArray() ? contents->getArrayItem(static_cast<int>(i)) : *contents;
                auto const& measured = occurrence(stream, page.contents[i]);
                debit(bytes, measured.facts.decoded_length);
                seen_.at(measured.facts.object) = true;
            }

            // The pinned qpdf joiner can insert at most one LF between two
            // occurrences, including empty ones. Reserve the worst case.
            auto page_separators = count ? count - 1 : 0;
            debit(separators, page_separators);
            auto decoded_bytes = before - bytes;
            results.push_back({page.object, decoded_bytes, decoded_bytes + page_separators});
        }

        // T164 already charged the T99 occurrence and decoded-byte budgets.
        // Reconcile the independently measured use without charging it again.
        require(remaining.content_occurrences == entering.content_occurrences - (initial_occurrences - occurrences) &&
                remaining.content_bytes == entering.content_bytes - (initial_bytes - bytes) &&
                remaining.content_separators == entering.content_separators);
        debit(remaining.content_separators, initial_separators - separators);
        for (auto const& measured : payloads_.streams()) {
            checkpoint_();
            require(measured.facts.role == StreamRole::rgb || seen_.at(measured.facts.object));
        }
    }

    void check_helpers()
    {
        auto const& expected = pages().frame().facts().pages;
        for (std::size_t pos = 0; pos < expected.size(); ++pos) {
            auto const& page = expected[pos];
            auto const& node = original_page(pos);
            original_contents(node, page.object);
            auto streams = QPDFPageObjectHelper(node.object).getPageContents();
            original_contents(node, page.object);
            require(streams.size() == page.contents.size());
            for (std::size_t i = 0; i < streams.size(); ++i) {
                checkpoint_();
                occurrence(streams[i], page.contents[i]);
            }
        }
    }

    void recheck_payloads(std::size_t reserved_raw)
    {
        auto const& projection = pages().frame().projection();
        auto source = projection.source();
        require(reserved_raw <= source.size());

        // Recheck each unique stream once, irrespective of page occurrences
        // or image visibility. T164 already reserved these raw bytes.
        for (auto const& measured : payloads_.streams()) {
            checkpoint_();
            check_stream(measured);
            auto const& layout = projection.layout().objects.at(measured.facts.object - 1);
            auto span = layout.payload.value();
            require(span.offset <= source.size() && span.length <= source.size() - span.offset &&
                    span.length == measured.facts.raw_length);
            debit(reserved_raw, span.length);
            auto stream = measured.stream;
            verify_raw_stream_bytes(stream, source.substr(span.offset, span.length), checkpoint_);
            check_stream(measured);
        }
        require(reserved_raw == 0);
    }

  private:
    NativePages const& pages() const { return payloads_.resources().pages(); }

    OriginalPageNode const& original_page(std::size_t pos) const
    {
        return pages().nodes().at(pages().pages().at(pos).node);
    }

    void require_original(QPDFObjectHandle const& handle, QPDFObjGen id)
    {
        require(id.getGen() == 0 && id.getObj() > 0 &&
                static_cast<std::size_t>(id.getObj()) < slots_.size() &&
                handle.getObjGen() == id && handle.getOwningQPDF() == &pdf_ &&
                handle.isSameObjectAs(pdf_.getObject(id)));
    }

    std::optional<QPDFObjectHandle> original_contents(OriginalPageNode const& node, int object)
    {
        checkpoint_();
        require_original(node.object, QPDFObjGen(object, 0));
        auto current = node.object.getDictAsMap();
        auto actual = current.find("/Contents");
        auto saved = node.fields.find("/Contents");
        require((actual == current.end()) == (saved == node.fields.end()));
        if (saved == node.fields.end()) {
            checkpoint_();
            return std::nullopt;
        }
        require(saved->second.isSameObjectAs(actual->second));
        checkpoint_();
        return saved->second;
    }

    void check_stream(MeasuredStream const& measured)
    {
        auto stream = measured.stream;
        require_original(stream, QPDFObjGen(measured.facts.object, 0));
        require(stream.isStream() && !stream.isDataModified() &&
                stream.getDict().isSameObjectAs(measured.dictionary));
        auto length = measured.dictionary.getKey("/Length");
        require(length.getObjGen() == QPDFObjGen() && length.isInteger() &&
                length.getIntValue() == static_cast<long long>(measured.facts.raw_length));
        checkpoint_();
    }

    MeasuredStream const& occurrence(QPDFObjectHandle const& stream, int object)
    {
        auto measured = slots_.at(object);
        require(measured && measured->facts.role == StreamRole::contents);
        require_original(stream, QPDFObjGen(object, 0));
        require(stream.isSameObjectAs(measured->stream));
        checkpoint_();
        return *measured;
    }

    QPDF& pdf_;
    NativePayloads const& payloads_;
    Checkpoint const& checkpoint_;
    std::vector<MeasuredStream const*> slots_;
    std::vector<bool> seen_;
};

} // namespace

std::unique_ptr<NativeContents> NativeContents::check(
    std::unique_ptr<NativePayloads> payloads, NativeLayout::Cancelled const& cancelled) noexcept
{
    try {
        require(payloads && !cancelled());
        auto result = std::unique_ptr<NativeContents>(new NativeContents(std::move(payloads)));
        auto const& frame = result->payloads().resources().pages().frame();
        auto const& projection = frame.projection();
        auto& native = *projection.native_;
        Checkpoint checkpoint = [&] {
            require(!cancelled());
            native.check_clean([] { return false; });
        };
        checkpoint();
        projection.verify_values(100'000, cancelled);
        checkpoint();
        Agreement agreement(native.pdf_, result->payloads(), checkpoint);
        agreement.index_measurements();
        result->remaining_ = result->payloads().remaining();
        agreement.resolve_pages(frame.entering_, result->remaining_, result->pages_);
        agreement.check_helpers();

        // The helper's normalized vector must leave the original graph intact.
        native.compare(projection.layout(), cancelled);
        projection.verify_values(100'000, cancelled);

        // Stream and dictionary identity do not detect replacement of raw data.
        require(result->remaining_.raw_bytes <= frame.entering_.raw_bytes);
        agreement.recheck_payloads(frame.entering_.raw_bytes - result->remaining_.raw_bytes);
        checkpoint();
        return result;
    } catch (...) {
        return nullptr;
    }
}

} // namespace opencharter::signing
