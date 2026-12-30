// SPDX-License-Identifier: AGPL-3.0-or-later
// Included by the private synthetic T187 probe after its allocation observer.
namespace facts {
constexpr std::size_t digestBytes = 32;
constexpr std::size_t documentBytes = 39;
constexpr std::size_t pageBytes = 221;
constexpr std::size_t setBytes = 43;
constexpr unsigned maxDocumentBytes = 8 * 1024 * 1024;
constexpr unsigned maxSetBytes = 32 * 1024 * 1024;
constexpr int maxDocumentPages = 128;
constexpr int maxSetPages = 200;
constexpr int maxSide = 4096;
constexpr unsigned maxPagePixels = 16000000;
constexpr unsigned maxDocumentPixels = 128000000;
constexpr unsigned maxSetPixels = 256000000;
constexpr double dpi = 144;

constexpr std::array sources{"/facts-source-0", "/facts-source-1"};
using Digest = std::array<unsigned char, digestBytes>;
using Job = std::array<unsigned char, digestBytes + sources.size() * documentBytes>;
using DocumentDescriptor = std::span<const unsigned char, documentBytes>;

struct Fixture {
    std::span<const unsigned char> bytes;
    Digest digest;
};

#include "pdf_poppler_native_fixture_bytes.hh"
static_assert(fixtures.size() == sources.size());

constexpr char invalidJob[] = "Poppler facts job rejected.\n";
constexpr char invalidPlan[] = "Poppler facts planning disagreed.\n";

constexpr int cancelledStatus = 26;
volatile std::sig_atomic_t cancelled = 0;
volatile std::sig_atomic_t publishing = 0;

void cancel(int)
{
    if (publishing) {
        // Once publication starts, a flag check would race with successful exit.
        _Exit(cancelledStatus);
    }
    cancelled = 1;
}

bool abortPlan(void *)
{
    return cancelled != 0;
}

void requireActive()
{
    require(factsPlanning && rgbBitmaps == 0 && !initialMask, invalidPlan);
    if (abortPlan(nullptr)) {
        result("Poppler facts cancelled with zero bitmap allocations.\n", cancelledStatus);
    }
}

void readExact(const char *path, std::span<unsigned char> bytes)
{
    FILE *file = std::fopen(path, "rb");
    require(file && std::fread(bytes.data(), 1, bytes.size(), file) == bytes.size()
            && std::fgetc(file) == EOF && !std::ferror(file) && std::fclose(file) == 0, invalidJob);
}

unsigned readInteger(std::span<const unsigned char> bytes)
{
    unsigned value = 0;
    for (unsigned char byte : bytes) {
        value = (value << 8) | byte;
    }
    return value;
}

#ifdef POPPLER_DRAW_GRANT_CONTROL
#include "pdf_poppler_native_grant.hh"
#endif

class Frame {
public:
    void integer(Bits value, std::size_t length)
    {
        while (length > 0) {
            --length;
            byte(static_cast<unsigned char>(value >> (8 * length)));
        }
    }

    void append(std::span<const unsigned char> data)
    {
        for (unsigned char value : data) {
            byte(value);
        }
    }

    void real(double value)
    {
        require(std::isfinite(value), invalidPlan);
        integer(std::bit_cast<Bits>(value), 8);
    }

    template <std::size_t N>
    void words(const std::array<double, N> &values)
    {
        for (double value : values) {
            real(value);
        }
    }

#ifdef POPPLER_DRAW_GRANT_CONTROL
    [[noreturn]] void finishGrant(std::size_t pageCount, const DrawContext &context) const
    {
        require(used == setBytes + sources.size() * documentBytes + pageCount * pageBytes, invalidPlan);
        publishing = 1;
        requireActive();
        acceptGrant(context, std::span(bytes).first(used));
#ifdef POPPLER_CHECKED_DRAW
        _Exit(1);
#endif
    }
#endif

#ifdef POPPLER_CHECKED_DRAW
    auto view() const { return std::span(bytes).first(used); }
#endif

    [[noreturn]] void finish(std::size_t pageCount, std::string_view role) const
    {
        require(used == setBytes + sources.size() * documentBytes + pageCount * pageBytes, invalidPlan);
        publishing = 1;
        requireActive();
        const auto split = used / 2;
        require(write(STDOUT_FILENO, bytes.data(), split) == static_cast<ssize_t>(split), invalidPlan);
        if (role == "facts-publish-cancel") {
            require(std::raise(SIGTERM) == 0, invalidJob);
        }
        const auto rest = used - split;
        require(write(STDOUT_FILENO, bytes.data() + split, rest) == static_cast<ssize_t>(rest), invalidPlan);
        if (role == "facts-written-cancel") {
            require(std::raise(SIGTERM) == 0, invalidJob);
        }
        _Exit(0);
    }

private:
    void byte(unsigned char value)
    {
        require(used < bytes.size(), invalidPlan);
        bytes[used++] = value;
    }

    std::array<unsigned char, setBytes + sources.size() * documentBytes + maxSetPages * pageBytes> bytes{};
    std::size_t used = 0;
};

bool supportsRotation(int rotation)
{
    return rotation == 0 || rotation == 90 || rotation == 180 || rotation == 270;
}

int splashDimension(double extent)
{
    require(std::isfinite(extent) && extent > 0 && extent <= maxSide, invalidPlan);
    // SplashOutputDev::startPage rounds the live Gfx extent separately from the CLI slice.
    return std::max(1, static_cast<int>(extent + 0.5));
}

class ObservePage final : public OutputDev {
public:
    bool upsideDown() override
    {
        topDown = true;
        return topDown;
    }
    bool useDrawChar() override { return false; }
    bool interpretType3Chars() override { return false; }

    bool checkPageSlice(Page *page, double h, double v, int addedRotation, bool media, bool crop,
                        int x, int y, int w, int height, bool printing, bool (*abort)(void *), void *data,
                        bool (*)(Annot *, void *), void *) override
    {
        requireActive();
        require(!dispatched && h == dpi && v == dpi && addedRotation == 0 && !media && !printing
                && x == 0 && y == 0 && w >= 1 && w <= maxSide && height >= 1 && height <= maxSide, invalidPlan);
        dispatched = true;
        ordinal = page->getNum();
        reference = page->getRef();
        rotation = page->getRotate();
        mediaBox = box(page->getMediaBox());
        cropBox = box(page->getCropBox());
        slice = {x, y, w, height};
        cropRequested = crop;
        usedMediaBox = media;

        // Let Poppler build the same Gfx state the draw dispatch uses. Returning false
        // prevents displaySlice from fetching contents or interpreting page operators.
        const auto gfx = page->createGfx(this, h, v, addedRotation, media, crop, x, y, w, height, abort, data);
        require(gfx != nullptr, invalidPlan);
        return false;
    }

    void startPage(int page, GfxState *state, XRef *) override
    {
        requireActive();
        require(dispatched && !started && page == ordinal && state->getHDPI() == dpi && state->getVDPI() == dpi
                && state->getRotate() == rotation, invalidPlan);
        started = true;
        window = {state->getX1(), state->getY1(), state->getX2(), state->getY2()};
        std::memcpy(matrix.data(), state->getCTM(), sizeof(matrix));
        extent = {state->getPageWidth(), state->getPageHeight()};
        width = splashDimension(extent[0]);
        height = splashDimension(extent[1]);
    }

    void endPage() override
    {
        requireActive();
        require(started && !ended, invalidPlan);
        ended = true;
    }

    void clip(GfxState *state) override
    {
        requireActive();
        require(started && !ended && !clipped, invalidPlan);
        const auto *path = state->getPath();
        require(path->getNumSubpaths() == 1, invalidPlan);
        const auto *line = path->getSubpath(0);
        require(line->getNumPoints() == 5 && line->isClosed(), invalidPlan);
        clipBox = {line->getX(0), line->getY(0), line->getX(2), line->getY(2)};
        constexpr std::array<int, 5> xs{0, 2, 2, 0, 0}, ys{1, 1, 3, 3, 1};
        for (int i = 0; i < 5; ++i) {
            require(equalBits(std::array{line->getX(i), line->getY(i)}, std::array{clipBox[xs[i]], clipBox[ys[i]]}), invalidPlan);
        }
        clipped = true;
    }

    void saveState(GfxState *) override { result("Poppler planning interpreted a page operator.\n", 1); }
    void fill(GfxState *) override { result("Poppler planning interpreted a page operator.\n", 1); }
    void dump() override { result("Poppler planning interpreted a page operator.\n", 1); }

    unsigned encode(Frame &frame, int expectedOrdinal, unsigned remainingPixels)
    {
        const auto pixels = static_cast<unsigned>(width) * static_cast<unsigned>(height);
        requireActive();
        require(dispatched && started && ended && topDown && ordinal == expectedOrdinal
                && reference.num >= 1 && reference.num < 16384 && reference.gen == 0
                && supportsRotation(rotation) && clipped == cropRequested
                && (!clipped || equalBits(clipBox, cropBox)) && width == slice[2] && height == slice[3]
                && pixels > 0 && pixels <= maxPagePixels && pixels <= remainingPixels, invalidPlan);

        frame.integer(ordinal, 2);
        frame.integer(reference.num, 2);
        frame.integer(reference.gen, 2);
        frame.integer(rotation, 2);
        frame.words(mediaBox);
        frame.words(cropBox);
        frame.words(window);
        frame.words(clipBox);
        frame.words(matrix);
        frame.words(extent);
        for (const int coordinate : slice) {
            frame.integer(coordinate, 4);
        }
        frame.integer(width, 2);
        frame.integer(height, 2);
        frame.integer((usedMediaBox ? 0 : 1) | (topDown ? 2 : 0) | (clipped ? 4 : 0), 1);
        return pixels;
    }

#ifdef POPPLER_CHECKED_DRAW
    std::array<int, 2> geometry() const { return {width, height}; }
    friend class CheckedDraw;
#endif

private:
    bool dispatched = false, started = false, ended = false, clipped = false;
    bool cropRequested = false, usedMediaBox = false, topDown = false;
    int ordinal = 0, rotation = 0, width = 0, height = 0;
    Ref reference{};
    Box mediaBox{}, cropBox{}, window{}, clipBox{};
    Matrix matrix{};
    std::array<double, 2> extent{};
    std::array<int, 4> slice{};
};

void observe(Page &page, ObservePage &output)
{
    requireActive();
    const int rotation = page.getRotate();
    require(page.isOk() && supportsRotation(rotation), invalidPlan);
    const bool sideways = rotation == 90 || rotation == 270;
    const double width = ((sideways ? page.getCropHeight() : page.getCropWidth()) * dpi) / 72;
    const double height = ((sideways ? page.getCropWidth() : page.getCropHeight()) * dpi) / 72;
    require(width > 0 && width <= maxSide && height > 0 && height <= maxSide, invalidPlan);
    const auto sliceWidth = static_cast<int>(std::ceil(width));
    const auto sliceHeight = static_cast<int>(std::ceil(height));
    const bool needsClip = width < sliceWidth || height < sliceHeight;
    page.displaySlice(&output, dpi, dpi, 0, false, needsClip, 0, 0, sliceWidth, sliceHeight, false, abortPlan, nullptr,
                      [](Annot *, void *) { return false; });
}

#ifdef POPPLER_CHECKED_DRAW
#include "pdf_poppler_native_draw.hh"
#endif

[[noreturn]] void qualify(std::string_view role)
{
    struct sigaction action {};
    action.sa_handler = cancel;
    require(sigemptyset(&action.sa_mask) == 0 && sigaction(SIGTERM, &action, nullptr) == 0, invalidJob);
#ifdef POPPLER_DRAW_GRANT_CONTROL
    DrawContext context{};
    if (grantRole(role)) {
        takeGrantContext(context);
    }
#endif
    Job job{};
    readExact(role == "facts-descriptor-deny" ? "/facts-changed-job" : "/facts-job", job);
    Frame frame;
    frame.integer(0x4f43504641435400, 8);
    frame.integer(1, 2);
    frame.append(std::span(job).first<digestBytes>());
    frame.integer(sources.size(), 1);

#ifdef POPPLER_CHECKED_DRAW
    std::array<std::string, sources.size()> retained{};
#endif
    int totalPages = 0;
    unsigned totalBytes = 0, totalPixels = 0;
    for (std::size_t slot = 0; slot < sources.size(); ++slot) {
#ifdef POPPLER_DRAW_GRANT_CONTROL
        if (role == "draw-grant-cancel" && slot == 1) {
            require(std::raise(SIGTERM) == 0, invalidJob);
        }
#endif
        if (role == "facts-cancel" && slot == 1) {
            require(std::raise(SIGTERM) == 0, invalidJob);
        }
        requireActive();
        const DocumentDescriptor descriptor(job.data() + digestBytes + slot * documentBytes, documentBytes);
        const auto length = readInteger(descriptor.subspan<1, 4>());
        const int expectedPages = readInteger(descriptor.subspan<37, 2>());
        require(descriptor[0] == slot && length > 0 && length <= maxDocumentBytes && length <= maxSetBytes - totalBytes
                && expectedPages > 0 && expectedPages <= maxDocumentPages && expectedPages <= maxSetPages - totalPages, invalidJob);
        totalBytes += length;

        const auto &fixture = fixtures[slot];
#ifdef POPPLER_CHECKED_DRAW
        const std::string &source = retained[slot] = [&] {
#else
        const std::string source = [&] {
#endif
            std::string bytes(length, '\0');
            const char *path = role == "facts-source-deny" && slot == 1 ? "/facts-changed-source" : sources[slot];
#ifdef POPPLER_DRAW_GRANT_CONTROL
            if (role == "draw-grant-source-deny" && slot == 1) {
                path = "/facts-changed-source";
            }
#endif
            readExact(path, {reinterpret_cast<unsigned char *>(bytes.data()), bytes.size()});
            return bytes;
        }();
        const std::span observed(reinterpret_cast<const unsigned char *>(source.data()), source.size());
        if (!std::ranges::equal(observed, fixture.bytes)) {
            requireActive();
            result("Poppler facts source denied with zero bitmap allocations.\n", 27);
        }
        if (!std::ranges::equal(fixture.digest, descriptor.subspan<5, digestBytes>())) {
            requireActive();
            result("Poppler facts descriptor denied with zero bitmap allocations.\n", 25);
        }
        PDFDoc doc(new MemStream(source.data(), 0, source.size(), Object(objNull)), {}, {},
                   [] { result("Poppler reconstructed the xref.\n", 1); });
        require(doc.isOk() && doc.getNumPages() == expectedPages, invalidPlan);
        frame.integer(slot, 1);
        frame.integer(source.size(), 4);
        frame.append(fixture.digest);
        frame.integer(doc.getNumPages(), 2);

        unsigned pixels = 0;
        for (int ordinal = 1; ordinal <= expectedPages; ++ordinal) {
            requireActive();
            auto *page = doc.getPage(ordinal);
            require(page != nullptr, invalidPlan);
            ObservePage plan;
            observe(*page, plan);
            pixels += plan.encode(frame, ordinal, std::min(maxDocumentPixels - pixels, maxSetPixels - totalPixels - pixels));
        }
        require(doc.getPage(expectedPages + 1) == nullptr, invalidPlan);
        totalPages += expectedPages;
        totalPixels += pixels;
    }
#ifdef POPPLER_CHECKED_DRAW
    if (checkedRole(role)) {
        require(frame.view().size() == setBytes + sources.size() * documentBytes + totalPages * pageBytes, invalidPlan);
        requireActive();
        publishing = 1;
        acceptGrant(context, frame.view(), true);
        drawCheckedSet(role, context, retained, frame.view());
    }
#endif
#ifdef POPPLER_DRAW_GRANT_CONTROL
    if (grantRole(role)) {
        frame.finishGrant(totalPages, context);
    }
#endif
    frame.finish(totalPages, role);
}
} // namespace facts
