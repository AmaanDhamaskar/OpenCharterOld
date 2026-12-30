// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic, process-local instrumentation for the pinned Debian Poppler ABI.
#include <algorithm>
#include <array>
#include <bit>
#include <cerrno>
#include <cfenv>
#include <cmath>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <cstring>
#ifdef POPPLER_DRAW_GRANT_CONTROL
#include <ctime>
#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>
#endif
#include <dlfcn.h>
#include <limits>
#ifdef POPPLER_ALLOCATION_CONTROL
#include <new>
#endif
#include <link.h>
#ifdef POPPLER_CHECKED_DRAW
#include <optional>
#endif
#include <span>
#include <string>
#include <string_view>
#include <sys/auxv.h>
#include <type_traits>
#include <unistd.h>

#include <poppler/Error.h>
#include <poppler/Gfx.h>
#include <poppler/GfxState.h>
#include <poppler/GlobalParams.h>
#include <poppler/PDFDoc.h>
#include <poppler/Page.h>
#include <poppler/SplashOutputDev.h>
#include <poppler/Stream.h>
#include <poppler/splash/Splash.h>
#include <poppler/splash/SplashBitmap.h>

namespace {
using namespace std::literals;
using Bits = std::uint64_t;
using Box = std::array<double, 4>;
using Matrix = std::array<double, 6>;
using Separations = std::vector<std::unique_ptr<GfxSeparationColorSpace>>;
using BitmapConstructor = void (*)(SplashBitmap *, int, int, int, SplashColorMode, bool, bool, const Separations *);

static_assert(POPPLER_VERSION == "25.03.0"sv);
static_assert(std::is_same_v<SplashCoord, double> && sizeof(SplashCoord) == 8);
static_assert(std::numeric_limits<double>::is_iec559 && std::numeric_limits<double>::digits == 53);
static_assert(__FLT_EVAL_METHOD__ == 0);
#ifdef __FAST_MATH__
#error The probe requires strict floating-point comparisons.
#endif

enum class Mode { Draw, Clip, Deny, InitialFailure, ResizeFailure, IdentityMismatch };
Mode qualificationMode = Mode::Draw;
BitmapConstructor realBitmap = nullptr;
int rgbBitmaps = 0;
bool initialMask = false;
int allocations = 0;
size_t expectedBytes[2]{};
bool insideBitmap = false;
bool injected = false;
bool rgbFailed = false;
bool factsPlanning = false;

#ifdef POPPLER_ALLOCATION_CONTROL
enum class BitmapSite { Initial, Mask, Resize };
enum class Storage {
    Object, Pixels, Alpha, Metadata, WrongStride, WrongPadding, WrongWidth, WrongHeight, WrongMode,
    OutsideBounds, Nonfinite, Zero,
};
struct AllocationDenial {
    std::string_view role;
    BitmapSite site;
    Storage storage;
};
constexpr std::array allocationDenials{
    AllocationDenial{"initial-object-failure", BitmapSite::Initial, Storage::Object},
    AllocationDenial{"initial-metadata-failure", BitmapSite::Initial, Storage::Metadata},
    AllocationDenial{"initial-rgb-failure", BitmapSite::Initial, Storage::Pixels},
    AllocationDenial{"initial-alpha-failure", BitmapSite::Initial, Storage::Alpha},
    AllocationDenial{"mask-object-failure", BitmapSite::Mask, Storage::Object},
    AllocationDenial{"mask-metadata-failure", BitmapSite::Mask, Storage::Metadata},
    AllocationDenial{"mask-storage-failure", BitmapSite::Mask, Storage::Pixels},
    AllocationDenial{"resize-object-failure", BitmapSite::Resize, Storage::Object},
    AllocationDenial{"resize-metadata-failure", BitmapSite::Resize, Storage::Metadata},
    AllocationDenial{"resize-rgb-failure", BitmapSite::Resize, Storage::Pixels},
    AllocationDenial{"resize-alpha-failure", BitmapSite::Resize, Storage::Alpha},
    AllocationDenial{"wrong-stride", BitmapSite::Initial, Storage::WrongStride},
    AllocationDenial{"wrong-padding", BitmapSite::Initial, Storage::WrongPadding},
    AllocationDenial{"wrong-width", BitmapSite::Initial, Storage::WrongWidth},
    AllocationDenial{"wrong-height", BitmapSite::Initial, Storage::WrongHeight},
    AllocationDenial{"wrong-mode", BitmapSite::Initial, Storage::WrongMode},
    AllocationDenial{"outside-bounds", BitmapSite::Resize, Storage::OutsideBounds},
    AllocationDenial{"nonfinite-bounds", BitmapSite::Resize, Storage::Nonfinite},
    AllocationDenial{"zero-bounds", BitmapSite::Resize, Storage::Zero},
};
const AllocationDenial *allocationDenial = nullptr;
BitmapSite bitmapSite = BitmapSite::Initial;
bool drawArmed = false;
int faultCall = 0;
int bitmapClears = 0;
using ClearBitmap = void (*)(Splash *, SplashColorPtr, unsigned char);
ClearBitmap realClear = nullptr;

#ifdef POPPLER_CHECKED_DRAW
using DestroyBitmap = void (*)(SplashBitmap *);
DestroyBitmap realDestroy = nullptr;
std::array<int, 2> pageGeometry{}, imageGeometry{};
std::array<SplashBitmap *, 3> bitmapOwners{};
unsigned liveBitmaps = 0;
unsigned bitmapObjects = 0;
SplashBitmap *imageBitmap = nullptr;
bool allocatingImage = false;
#endif

bool faultAt(BitmapSite site, Storage storage)
{
    return allocationDenial && allocationDenial->site == site && allocationDenial->storage == storage;
}
#endif

[[noreturn]] void result(const char *message, int status)
{
    // Only fixed strings are passed here. No parser or loader diagnostics are forwarded.
    if (write(STDOUT_FILENO, message, std::strlen(message)) < 0) {
        _Exit(1);
    }
    _Exit(status);
}

void require(bool ok, const char *message)
{
    if (!ok) {
        result(message, 1);
    }
}

#ifdef POPPLER_ALLOCATION_CONTROL
void observeFault()
{
    require(allocationDenial && bitmapClears == (allocationDenial->site == BitmapSite::Resize ? 1 : 0),
            "Poppler bitmap clear count disagreed.\n");
    constexpr char message[] = "Poppler synthetic bitmap fault observed.\n";
    require(write(STDOUT_FILENO, message, sizeof(message) - 1) == static_cast<ssize_t>(sizeof(message) - 1),
            "Poppler synthetic bitmap fault disagreed.\n");
    injected = true;
}
#endif

template <std::size_t N>
bool equalBits(const std::array<double, N> &a, const std::array<double, N> &b)
{
    return std::bit_cast<std::array<Bits, N>>(a) == std::bit_cast<std::array<Bits, N>>(b);
}

struct Loaded {
    std::array<std::array<char, 128>, 96> names{};
    std::array<bool, 96> seen{};
    size_t count = 0;
    bool loader = false;
};

int loadedObject(dl_phdr_info *info, size_t, void *opaque)
{
    auto &loaded = *static_cast<Loaded *>(opaque);
    std::string_view name(info->dlpi_name);
    if (name.empty() || name == "linux-vdso.so.1") {
        return 0;
    }
    for (size_t i = 0; i < loaded.count; ++i) {
        if (name == loaded.names[i].data() && !loaded.seen[i]) {
            loaded.seen[i] = true;
            if (name == "/runtime/" PROBE_LOADER) {
                loaded.loader = info->dlpi_addr == getauxval(AT_BASE);
            }
            return 0;
        }
    }
    return 1;
}

bool linkage()
{
    Loaded loaded;
    FILE *manifest = std::fopen("/closure", "r");
    if (!manifest) {
        return false;
    }
    while (loaded.count < loaded.names.size()) {
        auto &entry = loaded.names[loaded.count];
        if (!std::fgets(entry.data(), entry.size(), manifest)) {
            break;
        }
        char *end = std::strchr(entry.data(), '\n');
        if (!end || !std::string_view(entry.data()).starts_with("/runtime/")) {
            std::fclose(manifest);
            return false;
        }
        *end = '\0';
        ++loaded.count;
    }
    bool complete = std::feof(manifest) && !std::ferror(manifest);
    std::fclose(manifest);
    if (!complete || dl_iterate_phdr(loadedObject, &loaded) != 0 || !loaded.loader) {
        return false;
    }
    for (size_t i = 0; i < loaded.count; ++i) {
        if (!loaded.seen[i]) {
            return false;
        }
    }
    void *symbol = dlvsym(RTLD_NEXT, REAL_BITMAP_CTOR, "POPPLER_147");
    Dl_info library{};
    if (!symbol || !dladdr(symbol, &library) || std::string_view(library.dli_fname) != "/runtime/libpoppler.so.147") {
        return false;
    }
    realBitmap = reinterpret_cast<BitmapConstructor>(symbol);
#ifdef POPPLER_ALLOCATION_CONTROL
    void *clear = dlvsym(RTLD_NEXT, "_ZN6Splash5clearEPhh", "POPPLER_147");
    Dl_info clearLibrary{};
    if (!clear || !dladdr(clear, &clearLibrary) || clearLibrary.dli_fbase != library.dli_fbase) {
        return false;
    }
    realClear = reinterpret_cast<ClearBitmap>(clear);
#ifdef POPPLER_CHECKED_DRAW
    void *destroy = dlvsym(RTLD_NEXT, "_ZN12SplashBitmapD1Ev", "POPPLER_147");
    Dl_info destroyLibrary{};
    if (!destroy || !dladdr(destroy, &destroyLibrary) || destroyLibrary.dli_fbase != library.dli_fbase) {
        return false;
    }
    realDestroy = reinterpret_cast<DestroyBitmap>(destroy);
#endif
#endif
    return true;
}

void checkFloatingPoint()
{
    volatile double subnormal = std::numeric_limits<double>::denorm_min();
    double doubled = subnormal + subnormal;
    require(std::fegetround() == FE_TONEAREST && std::bit_cast<Bits>(doubled) == 2,
            "Poppler floating-point environment rejected.\n");
}

// Page tree order is different from xref order. The first page inherits a translated,
// partially out-of-media crop and rotation. The second requests a single RGB pixel.
std::string fixture()
{
    const std::array<std::string_view, 6> objects{
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [4 1 R 3 0 R] /Count 2 /MediaBox [-0.000001 0 12 10]"
        " /CropBox [4.25 0.25 13 7.25] /Rotate 90 /Resources << >> >>",
        "<< /Type /Page /Parent 2 0 R /CropBox [1.125 2.125 1.5 2.5] /Rotate 0 /Contents 6 0 R >>",
        "<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>",
        "<< /Length 20 >>\nstream\n4.25 .25 8 7 re f\n \nendstream",
        "<< /Length 22 >>\nstream\n1.125 2 .5 .5 re f\n  \nendstream",
    };
    std::string pdf = "%PDF-1.4\n";
    std::string xref = "xref\n0 7\n0000000000 65535 f \n";
    for (size_t i = 0; i < objects.size(); ++i) {
        const int generation = i == 3 ? 1 : 0;
        char entry[32];
        std::snprintf(entry, sizeof(entry), "%010zu %05d n \n", pdf.size(), generation);
        xref += entry;
        pdf += std::to_string(i + 1) + " " + std::to_string(generation) + " obj\n";
        pdf += objects[i];
        pdf += "\nendobj\n";
    }
    return pdf + xref + "trailer\n<< /Root 1 0 R /Size 7 >>\nstartxref\n" + std::to_string(pdf.size()) + "\n%%EOF\n";
}

struct Expected {
    int ordinal;
    Ref reference;
    int rotation;
    Box crop;
    Box window;
    Matrix matrix;
    int width, height;
};

constexpr std::array<Expected, 2> expectations{{
    {1, {4, 1}, 90, {4.25, .25, 12, 7.25}, {4.25, .25, 12.25, 7.25}, {0, 2, 2, 0, -.5, -8.5}, 14, 16},
    {2, {3, 0}, 0, {1.125, 2.125, 1.5, 2.5}, {1.125, 2, 1.625, 2.5}, {2, 0, 0, -2, -2.25, 5}, 1, 1},
}};

Box box(const PDFRectangle *r)
{
    return {r->x1, r->y1, r->x2, r->y2};
}

#include "pdf_poppler_native_facts.hh"

bool checkSlice(const Expected &e, Page *page, double h, double v, int rotate, bool media, int x, int y, int w, int height, bool printing)
{
    // The pinned lexer repeatedly multiplies the digit scale by binary64 0.1.
    constexpr double small = -0x1.0c6f7a0b5ed8fp-20;
    return page->getNum() == e.ordinal && page->getRef() == e.reference && page->getRotate() == e.rotation
        && equalBits(box(page->getMediaBox()), Box{small, 0, 12, 10}) && equalBits(box(page->getCropBox()), e.crop)
        && h == 144 && v == 144 && rotate == 0 && !media && x == 0 && y == 0
        && w == e.width && height == e.height && !printing;
}

void checkState(const Expected &e, const GfxState *state)
{
    Matrix matrix;
    std::memcpy(matrix.data(), state->getCTM(), sizeof(matrix));
    require(equalBits(matrix, e.matrix)
            && equalBits(Box{state->getX1(), state->getY1(), state->getX2(), state->getY2()}, e.window)
            && state->getHDPI() == 144 && state->getVDPI() == 144 && state->getRotate() == e.rotation
            && state->getPageWidth() == e.width && state->getPageHeight() == e.height,
            "Poppler live Gfx state disagreed.\n");
}

void checkClip(const Expected &e, GfxState *state)
{
    const auto *path = state->getPath();
    require(path->getNumSubpaths() == 1, "Poppler crop path disagreed.\n");
    const auto *subpath = path->getSubpath(0);
    require(subpath->getNumPoints() == 5 && subpath->isClosed(), "Poppler crop path disagreed.\n");
    constexpr std::array<int, 5> xs{0, 2, 2, 0, 0}, ys{1, 1, 3, 3, 1};
    for (size_t point = 0; point < xs.size(); ++point) {
        require(equalBits(std::array{subpath->getX(point), subpath->getY(point)}, std::array{e.crop[xs[point]], e.crop[ys[point]]}),
                "Poppler crop path disagreed.\n");
    }
}

class Plan final : public OutputDev {
public:
    explicit Plan(const Expected &expected) : expected(expected) {}
    bool upsideDown() override { return true; }
    bool useDrawChar() override { return false; }
    bool interpretType3Chars() override { return false; }

    bool checkPageSlice(Page *page, double h, double v, int rotate, bool media, bool crop, int x, int y, int w, int height,
                        bool printing, bool (*abort)(void *), void *data, bool (*)(Annot *, void *), void *) override
    {
        require(!checked && crop == (qualificationMode == Mode::Clip), "Poppler plan dispatch disagreed.\n");
        checked = checkSlice(expected, page, h, v, rotate, media, x, y, w, height, printing);
        if (checked) {
            // This is Poppler's real Gfx construction path. Do not interpret page operators.
            page->createGfx(this, h, v, rotate, media, crop, x, y, w, height, abort, data);
        }
        return false;
    }

    void startPage(int ordinal, GfxState *state, XRef *) override
    {
        require(ordinal == expected.ordinal && ++starts == 1 && rgbBitmaps == 0 && !initialMask, "Poppler planned with a bitmap.\n");
        checkState(expected, state);
    }

    void clip(GfxState *state) override
    {
        ++clips;
        checkClip(expected, state);
    }

    void fill(GfxState *) override { result("Poppler planning interpreted a page operator.\n", 1); }

    const Expected &expected;
    bool checked = false;
    int starts = 0;
    int clips = 0;
};

class Draw final : public SplashOutputDev {
public:
    Draw(const Expected &expected, SplashColorPtr paper)
        : SplashOutputDev(splashModeRGB8, 4, false, paper, true), expected(expected)
    {
        setFontAntialias(false);
        setVectorAntialias(false);
    }

    bool checkPageSlice(Page *page, double h, double v, int rotate, bool media, bool crop, int x, int y, int w, int height,
                        bool printing, bool (*)(void *), void *, bool (*)(Annot *, void *), void *) override
    {
        require(!checked && crop == (qualificationMode == Mode::Clip) && checkSlice(expected, page, h, v, rotate, media, x, y, w, height, printing),
                "Poppler draw dispatch disagreed.\n");
        checked = true;
        return true;
    }

    void startPage(int ordinal, GfxState *state, XRef *xref) override
    {
        require(checked && ordinal == expected.ordinal && ++starts == 1 && rgbBitmaps == 1 && initialMask, "Poppler draw initialization disagreed.\n");
        checkState(expected, state);
#ifdef POPPLER_ALLOCATION_CONTROL
        if (allocationDenial && allocationDenial->storage >= Storage::OutsideBounds) {
            // Bypass the probe's already successful plan check for this single
            // call to the real base method. Its own bounds check must reject.
            double extent = 17;
            double dpi = 72;
            if (allocationDenial->storage == Storage::Nonfinite) {
                extent = std::numeric_limits<double>::max();
                dpi = 144;
            } else if (allocationDenial->storage == Storage::Zero) {
                extent = 0;
            }
            const PDFRectangle box(0, 0, extent, 1);
            GfxState invalid(dpi, dpi, &box, 0, true);
            observeFault();
            SplashOutputDev::startPage(ordinal, &invalid, xref);
            result("Poppler continued after a bitmap fault.\n", 1);
        }
#endif
        SplashOutputDev::startPage(ordinal, state, xref);
#ifdef POPPLER_ALLOCATION_CONTROL
        require(!injected, "Poppler continued after a bitmap fault.\n");
#endif
        if (qualificationMode == Mode::ResizeFailure) {
            require(injected && rgbBitmaps == 3 && getBitmapWidth() == 1 && getBitmapHeight() == 1, "Poppler fallback observation disagreed.\n");
            result("Poppler resize allocation failed and its 1x1 fallback was denied.\n", 23);
        }
        Matrix matrix;
        std::memcpy(matrix.data(), getSplash()->getMatrix(), sizeof(matrix));
        require(equalBits(matrix, expected.matrix) && getBitmapWidth() == expected.width && getBitmapHeight() == expected.height
                && rgbBitmaps == (expected.width == 1 ? 1 : 2), "Poppler live Splash state disagreed.\n");
    }

    void clip(GfxState *state) override
    {
        ++clips;
        checkClip(expected, state);
        SplashOutputDev::clip(state);
    }

    void fill(GfxState *state) override
    {
        require(starts == 1 && !injected && ++fills == 1, "Poppler draw operator was unexpected.\n");
        SplashOutputDev::fill(state);
    }

    const Expected &expected;
    bool checked = false;
    int starts = 0;
    int clips = 0;
    int fills = 0;
};

void display(Page *page, OutputDev *output, const Expected &e)
{
    const int width = static_cast<int>(std::ceil(2 * page->getCropWidth()));
    const int height = static_cast<int>(std::ceil(2 * page->getCropHeight()));
    const bool turned = page->getRotate() == 90;
    const int sliceWidth = turned ? height : width;
    const int sliceHeight = turned ? width : height;
    require(sliceWidth == e.width && sliceHeight == e.height, "Poppler synthetic slice bounds disagreed.\n");
    page->displaySlice(output, 144, 144, 0, false, qualificationMode == Mode::Clip, 0, 0, sliceWidth, sliceHeight, false, nullptr, nullptr,
                       [](Annot *, void *) { return false; });
}
} // namespace

// Resolve both constructor entry points to the real pinned allocator; the complete
// and base constructor are aliases in this library. The malloc hook is active only
// during the real bitmap constructor's RGB and alpha storage calls.
extern "C" void *__libc_malloc(size_t) noexcept;
#ifdef POPPLER_ALLOCATION_CONTROL
void Splash::clear(SplashColorPtr color, unsigned char alpha)
{
    // Observe the entry to the real pixel fill, including calls made inside Poppler.
    require(!injected, "Poppler reached bitmap clear after a synthetic fault.\n");
    require(drawArmed && realClear && initialMask && bitmapClears < 2, "Poppler bitmap clear count disagreed.\n");
    ++bitmapClears;
    realClear(this, color, alpha);
}

void *operator new(size_t size, const std::nothrow_t &) noexcept
{
    if (insideBitmap && size == sizeof(Separations) && faultAt(bitmapSite, Storage::Metadata)) {
        require(!injected && allocations == (bitmapSite == BitmapSite::Mask ? 1 : 2),
                "Poppler synthetic bitmap fault disagreed.\n");
        observeFault();
        return nullptr;
    }
#ifdef POPPLER_CHECKED_DRAW
    if (!insideBitmap && size == sizeof(SplashBitmap)) {
        require(drawArmed && !factsPlanning, "Poppler checked bitmap object allocated before live checks.\n");
        ++bitmapObjects;
    }
#endif
    if (drawArmed && !insideBitmap && size == sizeof(SplashBitmap)) {
        require(!injected, "Poppler continued after a bitmap fault.\n");
        const BitmapSite site = rgbBitmaps == 0 ? BitmapSite::Initial : (initialMask ? BitmapSite::Resize : BitmapSite::Mask);
        if (faultAt(site, Storage::Object)) {
            observeFault();
            return nullptr;
        }
    }
    try {
        return ::operator new(size);
    } catch (const std::bad_alloc &) {
        return nullptr;
    }
}
#endif

#ifdef POPPLER_CHECKED_DRAW
SplashBitmap::~SplashBitmap()
{
    auto owner = std::ranges::find(bitmapOwners, this);
    require(realDestroy && owner != bitmapOwners.end() && liveBitmaps > 0, "Poppler checked bitmap release disagreed.\n");
    *owner = nullptr;
    --liveBitmaps;
    if (imageBitmap == this) {
        imageBitmap = nullptr;
    }
    realDestroy(this);
}
#endif

extern "C" void *malloc(size_t size) noexcept
{
#ifdef POPPLER_CHECKED_DRAW
    if (allocatingImage && allocations == 0) {
        require(size == expectedBytes[0], "Poppler checked image bytes disagreed.\n");
        ++allocations;
        return __libc_malloc(size);
    }
#endif
#ifdef POPPLER_ALLOCATION_CONTROL
    if (insideBitmap && allocations < (bitmapSite == BitmapSite::Mask ? 1 : 2) && !rgbFailed) {
        require(size == expectedBytes[allocations], "Poppler bitmap allocation order disagreed.\n");
        if (++allocations == faultCall) {
            // The pinned constructor short-circuits alpha on RGB failure. The
            // next malloc is separation metadata and must not be injected.
            rgbFailed = allocations == 1;
            errno = ENOMEM;
            return nullptr;
        }
    }
#else
    if (insideBitmap && !rgbFailed && allocations < 2) {
        require(size == expectedBytes[allocations], "Poppler bitmap allocation order disagreed.\n");
        ++allocations;
        if (allocations == 1 && ((qualificationMode == Mode::InitialFailure && rgbBitmaps == 1) || (qualificationMode == Mode::ResizeFailure && rgbBitmaps == 2))) {
            injected = true;
            rgbFailed = true;
            errno = ENOMEM;
            return nullptr;
        }
    }
#endif
    return __libc_malloc(size);
}

SplashBitmap::SplashBitmap(int w, int h, int pad, SplashColorMode color, bool alpha, bool topDown, const Separations *separations)
{
    require(!factsPlanning, "Poppler facts attempted bitmap allocation.\n");
#ifdef POPPLER_CHECKED_DRAW
    require(realBitmap && !insideBitmap && !allocatingImage && topDown && drawArmed,
            "Poppler checked bitmap dispatch disagreed.\n");
    auto owner = std::ranges::find(bitmapOwners, static_cast<SplashBitmap *>(nullptr));
    require(owner != bitmapOwners.end(), "Poppler checked bitmap concurrency disagreed.\n");
    *owner = this;
    ++liveBitmaps;
    if (separations) {
        require(!imageBitmap && std::array{w, h} == imageGeometry && w > 0 && h > 0
                    && pad == 1 && color == splashModeRGB8 && !alpha && separations->empty(),
                "Poppler checked image allocation disagreed.\n");
        expectedBytes[0] = 3 * w * h;
        allocations = 0;
        allocatingImage = true;
        realBitmap(this, w, h, pad, color, alpha, topDown, separations);
        allocatingImage = false;
        require(allocations == 1 && getDataPtr() && !getAlphaPtr() && getRowSize() == 3 * w,
                "Poppler checked image storage disagreed.\n");
        imageBitmap = this;
        return;
    }
#else
    require(realBitmap && !insideBitmap && topDown && !separations, "Poppler bitmap constructor disagreed.\n");
#endif
#ifdef POPPLER_ALLOCATION_CONTROL
    require(!injected, "Poppler continued after a bitmap fault.\n");
    const bool mask = color == splashModeMono1;
    bitmapSite = mask ? BitmapSite::Mask : (rgbBitmaps == 0 ? BitmapSite::Initial : BitmapSite::Resize);
    if (mask) {
        require(rgbBitmaps == 1 && !initialMask && w == 4 && h == 4 && pad == 1 && !alpha,
                "Poppler initial antialias mask disagreed.\n");
    } else {
#ifdef POPPLER_CHECKED_DRAW
        const bool sizeMatches = rgbBitmaps == 0 ? w == 1 && h == 1 : std::array{w, h} == pageGeometry;
        require(sizeMatches && ++rgbBitmaps <= 2 && color == splashModeRGB8 && pad == 4 && alpha,
                "Poppler checked bitmap geometry disagreed.\n");
#else
        require(++rgbBitmaps <= 2 && color == splashModeRGB8 && pad == 4 && alpha
                    && (rgbBitmaps == 1 ? w == 1 && h == 1 : w == 14 && h == 16),
                "Poppler bitmap constructor disagreed.\n");
#endif
    }
    expectedBytes[0] = mask ? 4 : ((3 * w + 3) / 4) * 4 * h;
    expectedBytes[1] = w * h;
    allocations = 0;
    rgbFailed = false;
    faultCall = faultAt(bitmapSite, Storage::Pixels) ? 1 : (faultAt(bitmapSite, Storage::Alpha) ? 2 : 0);
    insideBitmap = true;
    realBitmap(this, w, h, pad, color, alpha, topDown, separations);
    insideBitmap = false;
    if (faultCall) {
        require(allocations == faultCall && bool(getDataPtr()) == (faultCall == 2) && !getAlphaPtr(),
                "Poppler synthetic bitmap fault disagreed.\n");
        observeFault();
        return;
    }
    require(allocations == (mask ? 1 : 2) && getDataPtr() && bool(getAlphaPtr()) == !mask
                && getRowSize() * h == static_cast<int>(expectedBytes[0]), "Poppler bitmap storage disagreed.\n");
    // The real constructor has allocated storage for the original geometry.
    // Change one member in the interposed constructor and leave that storage intact.
    const bool wrongStride = faultAt(bitmapSite, Storage::WrongStride);
    const bool wrongPad = faultAt(bitmapSite, Storage::WrongPadding);
    const bool wrongWidth = faultAt(bitmapSite, Storage::WrongWidth);
    const bool wrongHeight = faultAt(bitmapSite, Storage::WrongHeight);
    const bool wrongMode = faultAt(bitmapSite, Storage::WrongMode);
    if (wrongStride || wrongPad || wrongWidth || wrongHeight || wrongMode) {
        require(getWidth() == 1 && getHeight() == 1 && getRowSize() == 4 && getRowPad() == 4
                    && getMode() == splashModeRGB8 && getSeparationList(), "Poppler synthetic bitmap fault disagreed.\n");
        if (wrongStride) {
            rowSize = 3;
        } else if (wrongPad) {
            rowPad = 8;
        } else if (wrongWidth) {
            width = 2;
        } else if (wrongHeight) {
            height = 2;
        } else {
            mode = splashModeBGR8;
        }
        require(getRowSize() == (wrongStride ? 3 : 4) && getRowPad() == (wrongPad ? 8 : 4)
                    && getWidth() == (wrongWidth ? 2 : 1) && getHeight() == (wrongHeight ? 2 : 1)
                    && getMode() == (wrongMode ? splashModeBGR8 : splashModeRGB8) && getDataPtr() && getAlphaPtr()
                    && getSeparationList(), "Poppler synthetic bitmap fault disagreed.\n");
        observeFault();
        return;
    }
    if (mask) {
        initialMask = true;
    }
#else
    if (color == splashModeMono1) {
        // The original Splash constructor starts with vector antialiasing enabled.
        require(rgbBitmaps == 1 && !initialMask && w == splashAASize && h == splashAASize && pad == 1 && !alpha,
                "Poppler initial antialias mask disagreed.\n");
        realBitmap(this, w, h, pad, color, alpha, topDown, separations);
        require(getDataPtr() && !getAlphaPtr(), "Poppler initial antialias mask disagreed.\n");
        initialMask = true;
        return;
    }
    require(w >= 1 && w <= 16 && h >= 1 && h <= 16
            && pad == 4 && color == splashModeRGB8 && alpha
            && ++rgbBitmaps <= 3 && (rgbBitmaps == 2 ? (w == 14 && h == 16) : (w == 1 && h == 1)),
            "Poppler bitmap constructor disagreed.\n");
    const size_t rgb = ((3 * w + 3) / 4) * 4 * h;
    expectedBytes[0] = rgb;
    expectedBytes[1] = w * h;
    allocations = 0;
    rgbFailed = false;
    insideBitmap = true;
    realBitmap(this, w, h, pad, color, alpha, topDown, separations);
    insideBitmap = false;
    if (!getDataPtr()) {
        require(rgbFailed && allocations == 1 && !getAlphaPtr() && ((qualificationMode == Mode::InitialFailure && rgbBitmaps == 1) || (qualificationMode == Mode::ResizeFailure && rgbBitmaps == 2)),
                "Poppler bitmap returned no RGB storage.\n");
        // With no RGB storage the next malloc is for an empty separation vector.
        if (qualificationMode == Mode::InitialFailure) {
            require(!initialMask, "Poppler initial antialias mask disagreed.\n");
            result("Poppler initial 1x1 RGB allocation failed and was denied.\n", 22);
        }
        return;
    }
    require(allocations == 2 && getAlphaPtr() && getRowSize() * h == static_cast<int>(rgb), "Poppler bitmap storage disagreed.\n");
#endif
}

int main(int argc, char **argv)
{
    require(argc == 2, "Poppler qualification role rejected.\n");
#ifdef POPPLER_ALLOCATION_CONTROL
    std::string_view role(argv[1]);
    for (const auto &denial : allocationDenials) {
        if (role == denial.role) {
            allocationDenial = &denial;
            role = denial.site == BitmapSite::Resize ? "clip" : "draw";
            break;
        }
    }
#else
    const std::string_view role(argv[1]);
#endif
    if (role == "facts" || role == "facts-descriptor-deny" || role == "facts-source-deny"
        || role == "facts-cancel" || role == "facts-publish-cancel" || role == "facts-written-cancel"
#ifdef POPPLER_DRAW_GRANT_CONTROL
        || facts::grantRole(role)
#endif
    ) {
        factsPlanning = true;
    } else if (role == "clip") {
        qualificationMode = Mode::Clip;
    } else if (role == "deny") {
        qualificationMode = Mode::Deny;
    } else if (role == "initial-failure") {
        qualificationMode = Mode::InitialFailure;
    } else if (role == "resize-failure") {
        qualificationMode = Mode::ResizeFailure;
    } else if (role == "linkage-deny") {
        qualificationMode = Mode::IdentityMismatch;
    } else {
        require(role == "draw", "Poppler qualification role rejected.\n");
    }
    if (!linkage()) {
        result("Poppler runtime linkage rejected.\n", 24);
    }
    require(qualificationMode != Mode::IdentityMismatch, "Poppler accepted alternate linkage.\n");
    checkFloatingPoint();
    setErrorCallback([](ErrorCategory, Goffset, const char *) { result("Poppler reported a diagnostic.\n", 1); });
    globalParams = std::make_unique<GlobalParams>();

    if (factsPlanning) {
        facts::qualify(role);
    }

    const std::string pdf = fixture();
    PDFDoc doc(new MemStream(pdf.data(), 0, pdf.size(), Object(objNull)), {}, {},
               [] { result("Poppler reconstructed the xref.\n", 1); });
    require(doc.isOk() && doc.getNumPages() == 2, "Poppler synthetic PDF rejected.\n");
    for (const auto &e : expectations) {
        Page *page = doc.getPage(e.ordinal);
        require(page && page->isOk(), "Poppler synthetic page rejected.\n");
        Expected expected = e;
        if (qualificationMode == Mode::Deny && e.ordinal == 2) {
            expected.reference.num += 1;
        }
        Plan plan(expected);
        display(page, &plan, e);
        if (!plan.checked) {
            require(qualificationMode == Mode::Deny && page->getNum() == 2 && plan.starts == 0 && rgbBitmaps == 0 && !initialMask,
                    "Poppler rejected an unexpected plan.\n");
            result("Poppler changed expectation denied with zero bitmap allocations.\n", 21);
        }
        require(plan.starts == 1 && plan.clips == (qualificationMode == Mode::Clip ? 1 : 0), "Poppler planned crop decision disagreed.\n");
    }
    require(qualificationMode != Mode::Deny && rgbBitmaps == 0 && !initialMask && !doc.getPage(3), "Poppler complete plan check disagreed.\n");

    const auto &e = expectations[qualificationMode == Mode::Clip || qualificationMode == Mode::ResizeFailure ? 0 : 1];
    SplashColor paper{255, 255, 255};
#ifdef POPPLER_ALLOCATION_CONTROL
    drawArmed = true;
#endif
    Draw draw(e, paper);
#ifdef POPPLER_ALLOCATION_CONTROL
    require(!injected, "Poppler continued after a bitmap fault.\n");
    require(bitmapClears == 1, "Poppler bitmap clear count disagreed.\n");
#endif
    draw.startDoc(&doc);
    display(doc.getPage(e.ordinal), &draw, e);
    require(draw.starts == 1 && draw.fills == 1 && draw.clips == (qualificationMode == Mode::Clip ? 1 : 0)
            && !injected && (qualificationMode == Mode::Draw || qualificationMode == Mode::Clip), "Poppler draw completion disagreed.\n");
#ifdef POPPLER_ALLOCATION_CONTROL
    require(bitmapClears == 2, "Poppler bitmap clear count disagreed.\n");
#endif
    SplashColor pixel{};
    const int marker = qualificationMode == Mode::Clip ? 1 : 0;
    draw.getBitmap()->getPixel(marker, marker, pixel);
    require(pixel[0] == 0 && pixel[1] == 0 && pixel[2] == 0, "Poppler synthetic RGB marker disagreed.\n");
    result(qualificationMode == Mode::Clip ? "Poppler live crop path, Splash matrix and resize allocation passed.\n"
                             : "Poppler live page plan and 1x1 initial allocation reuse passed.\n", 0);
}
