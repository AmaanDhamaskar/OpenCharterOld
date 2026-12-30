// SPDX-License-Identifier: AGPL-3.0-or-later
// Compiled only in the checked T211 fixture probe, inside namespace facts.

constexpr char drawDenied[] = "Poppler checked draw denied.\n";
constexpr char drawExpired[] = "Poppler checked draw expired.\n";
constexpr char dispatchDenied[] = "Poppler checked dispatch denied with zero bitmap allocations.\n";
constexpr char gfxDenied[] = "Poppler checked Gfx state denied with zero bitmap allocations.\n";
constexpr unsigned maxPageRgb = 3 * maxPagePixels;
constexpr unsigned maxDocumentRgb = 3 * maxDocumentPixels;
constexpr unsigned maxSetRgb = 3 * maxSetPixels;

void requireDraw(bool condition, const char *diagnostic = drawDenied)
{
    if (!condition) {
        result(diagnostic, 31);
    }
}

struct DrawDeadline {
    const DrawContext &context;
    Bits clockAdvance = 0;

    void check() const
    {
        if (abortPlan(nullptr)) {
            _Exit(cancelledStatus);
        }
        if (!liveGrant(std::span(context).subspan<deadlineOffset, 8>(), clockAdvance)) {
            result(drawExpired, 32);
        }
    }
};

void requireUnallocated()
{
    requireDraw(factsPlanning && !drawArmed && !liveBitmaps && !bitmapObjects
                && rgbBitmaps == 0 && !initialMask && bitmapClears == 0);
}

bool checkedRole(std::string_view role)
{
    constexpr std::array roles{
        "checked-draw"sv, "checked-matrix"sv, "checked-clip-missing"sv, "checked-clip-wrong"sv,
        "checked-late"sv, "checked-source"sv, "checked-cancel"sv, "checked-final-cancel"sv,
        "checked-deadline"sv, "checked-extra"sv, "checked-dispatch"sv, "checked-gfx"sv,
    };
    return std::ranges::find(roles, role) != roles.end();
}

bool skipAnnot(Annot *, void *) { return false; }

Box transformedBounds(const Box &crop, const Matrix &matrix)
{
    const auto x = [&](double u, double v) { return matrix[0] * u + matrix[2] * v + matrix[4]; };
    const auto y = [&](double u, double v) { return matrix[1] * u + matrix[3] * v + matrix[5]; };
    const auto xs = std::minmax({x(crop[0], crop[1]), x(crop[0], crop[3]), x(crop[2], crop[1]), x(crop[2], crop[3])});
    const auto ys = std::minmax({y(crop[0], crop[1]), y(crop[0], crop[3]), y(crop[2], crop[1]), y(crop[2], crop[3])});
    return {xs.first, ys.first, xs.second, ys.second};
}

double fixtureOperand(double nominal)
{
    // T217 wrote only eighth-point operands. Reproduce the pinned decimal
    // lexer's digit accumulation for the expected image operator, separately
    // from the exact binary64 page facts kept in the frame.
    const int units = static_cast<int>(std::round(std::abs(nominal) * 8));
    int fraction = (units % 8) * 125;
    double value = units / 8;
    double scale = 0.1;
    for (int place : {100, 10, 1}) {
        value += scale * (fraction / place);
        fraction %= place;
        scale *= 0.1;
    }
    return std::copysign(value, nominal);
}

class CheckedDraw final : public OutputDev {
public:
    CheckedDraw(const ObservePage &plan, const DrawDeadline &deadline, PDFDoc &doc, std::string_view fault)
        : plan(plan), deadline(deadline), doc(doc), fault(fault),
          cropDevice(transformedBounds(plan.cropBox, plan.matrix)),
          baseClip{0, 0, plan.width - 0.001, plan.height - 0.001},
          activeCrop{0, 0, std::min(cropDevice[2], baseClip[2]), std::min(cropDevice[3], baseClip[3])}
    {
        requireDraw(cropDevice[0] == 0 && cropDevice[1] == 0 && cropDevice[2] > 0 && cropDevice[3] > 0
                    && std::ceil(cropDevice[2]) == plan.width && std::ceil(cropDevice[3]) == plan.height);
    }

    bool upsideDown() override { return fault != "checked-gfx"; }
    bool useDrawChar() override { return true; }
    bool interpretType3Chars() override { return true; }

    void run(Page &page)
    {
        deadline.check();
        const int sliceX = plan.slice[0] + (fault == "checked-dispatch" ? 1 : 0);
        page.displaySlice(this, dpi, dpi, 0, false, plan.cropRequested, sliceX, plan.slice[1],
                          plan.slice[2], plan.slice[3], false, abortPlan, nullptr, skipAnnot, nullptr);
        const bool blank = plan.width == 1;
        requireDraw(ended && images == (blank ? 0 : 8) && culled == (blank ? 0 : 4),
                    "Poppler checked image count disagreed.\n");
        checkBase();
    }

    bool checkPageSlice(Page *page, double h, double v, int addedRotation, bool media, bool crop,
                        int x, int y, int width, int height, bool printing, bool (*abort)(void *),
                        void *abortData, bool (*annotation)(Annot *, void *), void *annotationData) override
    {
        deadline.check();
        requireUnallocated();
        requireDraw(!dispatched && page && h == dpi && v == dpi && addedRotation == 0 && !media && !printing
                    && abort == abortPlan && !abortData && annotation == skipAnnot && !annotationData
                    && crop == plan.cropRequested && std::array{x, y, width, height} == plan.slice
                    && page->getNum() == plan.ordinal && page->getRef() == plan.reference
                    && page->getRotate() == plan.rotation && equalBits(box(page->getMediaBox()), plan.mediaBox)
                    && equalBits(box(page->getCropBox()), plan.cropBox), dispatchDenied);
        dispatched = true;
        return true;
    }

    void startPage(int ordinal, GfxState *state, XRef *xref) override
    {
        deadline.check();
        requireUnallocated();
        requireDraw(dispatched && !splash && ordinal == plan.ordinal && state
                    && state->getHDPI() == dpi && state->getVDPI() == dpi && state->getRotate() == plan.rotation
                    && equalBits(Box{state->getX1(), state->getY1(), state->getX2(), state->getY2()}, plan.window)
                    && equalBits(std::array{state->getPageWidth(), state->getPageHeight()}, plan.extent)
                    && plan.extent[0] == plan.width && plan.extent[1] == plan.height
                    && equalBits(matrixOf(state->getCTM()), plan.matrix), gfxDenied);

        // The actual dispatch supplied this Gfx state. Only now may even
        // Splash's startup bitmap and mask be constructed.
        pageGeometry = plan.geometry();
        factsPlanning = false;
        drawArmed = true;
        SplashColor paper{255, 255, 255};
        splash.emplace(splashModeRGB8, 4, false, paper, true);
        splash->setEnableFreeType(false);
        splash->setFontAntialias(false);
        splash->setVectorAntialias(false);
        splash->startDoc(&doc);
        splash->startPage(ordinal, state, xref);
        if (fault == "checked-matrix") {
            Matrix incorrect = plan.matrix;
            incorrect[4] += 1;
            splash->getSplash()->setMatrix(incorrect.data());
        }
        checkMatrix(plan.matrix);
        checkSurface();
        // SplashState seeds its clip just inside the integer bitmap edge.
        checkClip(baseClip, "Poppler checked initial bitmap clip disagreed.\n");
    }

    void setDefaultCTM(const double *ctm) override
    {
        OutputDev::setDefaultCTM(ctm);
        splash->setDefaultCTM(ctm);
    }

    void updateAll(GfxState *state) override { splash->updateAll(state); }
    void saveState(GfxState *state) override { splash->saveState(state); }
    void restoreState(GfxState *state) override { splash->restoreState(state); }

    void updateCTM(GfxState *state, double a, double b, double c, double d, double e, double f) override
    {
        splash->updateCTM(state, a, b, c, d, e, f);
    }

    void clip(GfxState *state) override
    {
        deadline.check();
        requireDraw(splash && !clipped && !ended && plan.clipped);
        checkMatrix(plan.matrix);
        const auto *path = state->getPath();
        requireDraw(path->getNumSubpaths() == 1);
        const auto *line = path->getSubpath(0);
        requireDraw(line->getNumPoints() == 5 && line->isClosed());
        constexpr std::array<int, 5> xs{0, 2, 2, 0, 0}, ys{1, 1, 3, 3, 1};
        for (int i = 0; i < 5; ++i) {
            requireDraw(equalBits(std::array{line->getX(i), line->getY(i)},
                                  std::array{plan.clipBox[xs[i]], plan.clipBox[ys[i]]}));
        }
        if (fault == "checked-clip-wrong") {
            splash->getSplash()->clipToRect(0, 0, plan.width - 1, plan.height);
        } else if (fault != "checked-clip-missing") {
            splash->clip(state);
        }
        checkClip(activeCrop);
        clipped = true;
    }

    void drawImage(GfxState *state, Object *ref, Stream *stream, int width, int height,
                   GfxImageColorMap *colors, bool interpolate, const int *mask, bool inlineImage) override
    {
        deadline.check();
        requireDraw(splash && !ended && clipped == plan.clipped && plan.width > 1 && images < 8
                    && ref && ref->isRef() && width == 1 && height == 1 && colors
                    && colors->getBits() == 8 && colors->getColorSpace()->getMode() == csDeviceRGB
                    && colors->getNumPixelComps() == 3 && !interpolate && !mask && !inlineImage);
        checkSurface();
        checkClip(activeCrop);
        const Matrix actual = matrixOf(state->getCTM());
        Box nominal;
        std::ranges::transform(plan.cropBox, nominal.begin(), [](double value) { return std::round(value * 8) / 8; });
        Box lexicalCrop;
        std::ranges::transform(nominal, lexicalCrop.begin(), fixtureOperand);
        requireDraw(equalBits(lexicalCrop, plan.cropBox));
        const auto [left, bottom, right, top] = nominal;
        constexpr double inset = 0.5;
        const std::array<Box, 8> marks{{
            {left + inset, bottom + inset, 1, 1},
            {right - inset - 1, bottom + inset, 1, 1},
            {left + inset, top - inset - 1, 1, 1},
            {right - inset - 1, top - inset - 1, 1, 1},
            {right, bottom, inset, top - bottom},
            {left, top, right - left, inset},
            {left - inset, bottom, inset, top - bottom},
            {left, bottom - inset, right - left, inset},
        }};
        Box operands;
        std::ranges::transform(marks[images], operands.begin(), fixtureOperand);
        const auto [x, y, w, h] = operands;
        const auto &m = plan.matrix;
        const Matrix expected{m[0] * w, m[1] * w, m[2] * h, m[3] * h,
                              m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]};
        // Gfx's multiply may normalize signed zero in the image CTM.
        requireDraw(actual == expected, "Poppler checked image matrix disagreed.\n");
        checkMatrix(actual);

        // The reviewed fixture crop and image operands are exact eighths.
        // An edge-only contact has zero area in PDF space, even if the
        // lexer rounds an operand to an adjacent binary64 value. Splash's
        // floor/floor-plus-one image bounds can otherwise paint that edge.
        const auto [markX, markY, markWidth, markHeight] = marks[images];
        if (markX + markWidth <= left || markY + markHeight <= bottom || markX >= right || markY >= top) {
            stream->close();
            ++culled;
        } else {
            drawVisibleImage(state, ref, stream, width, height, colors, interpolate, mask, inlineImage, actual);
        }
        ++images;
        checkClip(activeCrop);
        deadline.check();
    }

    void drawVisibleImage(GfxState *state, Object *ref, Stream *stream, int width, int height,
                          GfxImageColorMap *colors, bool interpolate, const int *mask, bool inlineImage,
                          const Matrix &actual)
    {
        const Matrix imageMatrix{actual[0], actual[1], -actual[2], -actual[3],
                                 actual[2] + actual[4], actual[3] + actual[5]};
        const auto imageBox = transformedBounds(Box{0, 0, 1, 1}, imageMatrix);
        const int imageWidth = int(std::floor(imageBox[2]) - std::floor(imageBox[0])) + 1;
        const int imageHeight = int(std::floor(imageBox[3]) - std::floor(imageBox[1])) + 1;
        const bool sideways = plan.rotation == 90 || plan.rotation == 270;
        imageGeometry = sideways ? std::array{imageHeight, imageWidth} : std::array{imageWidth, imageHeight};
        requireDraw(imageGeometry[0] >= 1 && imageGeometry[0] <= 25 && imageGeometry[1] >= 1 && imageGeometry[1] <= 25);
        splash->drawImage(state, ref, stream, width, height, colors, interpolate, mask, inlineImage);
        imageGeometry = {};
        requireDraw(!imageBitmap);
    }

    void endPage() override
    {
        requireDraw(splash && !ended && clipped == plan.clipped);
        checkBase();
        splash->endPage();
        ended = true;
        checkBase();
    }

    void stroke(GfxState *) override { requireDraw(false); }
    void fill(GfxState *) override { requireDraw(false); }
    void eoFill(GfxState *) override { requireDraw(false); }
    void eoClip(GfxState *) override { requireDraw(false); }
    void clipToStrokePath(GfxState *) override { requireDraw(false); }
    void updateFont(GfxState *) override { requireDraw(false); }
    void beginTextObject(GfxState *) override { requireDraw(false); }

    void writeP6()
    {
        requireDraw(ended);
        checkBase();
        std::array<char, 32> header{};
        const auto size = std::snprintf(header.data(), header.size(), "P6\n%d %d\n255\n", plan.width, plan.height);
        requireDraw(size > 0 && std::size_t(size) < header.size());
        writeExact(header.data(), size);
        const auto *bitmap = splash->getBitmap();
        for (int row = 0; row < plan.height; ++row) {
            checkBase();
            writeExact(bitmap->getDataPtr() + row * bitmap->getRowSize(), 3 * plan.width);
        }
        checkBase();
    }

private:
    static Matrix matrixOf(const double *data)
    {
        Matrix result;
        std::memcpy(result.data(), data, sizeof(result));
        return result;
    }

    void writeExact(const void *data, int size)
    {
        deadline.check();
        requireDraw(write(STDOUT_FILENO, data, size) == size);
    }

    void checkSurface()
    {
        const auto *bitmap = splash->getBitmap();
        requireDraw(bitmap && bitmap->getDataPtr() && bitmap->getAlphaPtr() && bitmap->getSeparationList()
                    && bitmap->getSeparationList()->empty() && bitmap->getWidth() == plan.width
                    && bitmap->getHeight() == plan.height && bitmap->getMode() == splashModeRGB8
                    && bitmap->getRowPad() == 4 && bitmap->getRowSize() == (3 * plan.width + 3) / 4 * 4
                    && !splash->getFontAntialias() && !splash->getVectorAntialias() && !splash->getSplash()->getVectorAntialias(),
                    "Poppler checked surface disagreed.\n");
    }

    void checkMatrix(const Matrix &expected)
    {
        requireDraw(equalBits(matrixOf(splash->getSplash()->getMatrix()), expected), "Poppler checked matrix disagreed.\n");
    }

    void checkClip(const Box &expected, const char *diagnostic = "Poppler checked active clip disagreed.\n")
    {
        auto *clip = splash->getSplash()->getClip();
        requireDraw(clip && clip->getNumPaths() == 0
                    && equalBits(Box{clip->getXMin(), clip->getYMin(), clip->getXMax(), clip->getYMax()}, expected),
                    diagnostic);
    }

    void checkBase()
    {
        deadline.check();
        checkSurface();
        checkMatrix(plan.matrix);
        checkClip(activeCrop);
    }

    const ObservePage &plan;
    const DrawDeadline &deadline;
    PDFDoc &doc;
    const std::string_view fault;
    const Box cropDevice, baseClip, activeCrop;
    int images = 0, culled = 0;
    bool dispatched = false, ended = false, clipped = false;
    std::optional<SplashOutputDev> splash;
};

[[noreturn]] void drawCheckedSet(std::string_view role, const DrawContext &context,
                                const std::array<std::string, sources.size()> &retained,
                                std::span<const unsigned char> approved)
{
    std::size_t offset = setBytes;
    unsigned setPixels = maxSetPixels, setRgb = maxSetRgb;
    unsigned finished = 0;
    DrawDeadline deadline{context};
    for (std::size_t slot = 0; slot < sources.size(); ++slot) {
        deadline.check();
        const auto &source = retained[slot];
        auto activeSource = role == "checked-source" && slot == 1 ? "/facts-changed-source" : sources[slot];
        std::string dispatchBytes(source.size(), '\0');
        readExact(activeSource, {reinterpret_cast<unsigned char *>(dispatchBytes.data()), dispatchBytes.size()});
        const auto descriptor = approved.subspan(offset, documentBytes);
        requireDraw(dispatchBytes == source && descriptor[0] == slot && readInteger(descriptor.subspan(1, 4)) == source.size()
                    && std::ranges::equal(fixtures[slot].digest, descriptor.subspan(5, digestBytes)));
        const auto pageCount = readInteger(descriptor.subspan(37, 2));
        offset += documentBytes;
        PDFDoc doc(new MemStream(source.data(), 0, source.size(), Object(objNull)), {}, {},
                   [] { requireDraw(false); });
        requireDraw(doc.isOk() && unsigned(doc.getNumPages()) == pageCount);
        unsigned documentPixels = maxDocumentPixels, documentRgb = maxDocumentRgb;
        for (unsigned ordinal = 1; ordinal <= pageCount; ++ordinal) {
            deadline.check();
            requireDraw(offset + pageBytes <= approved.size());
            auto *page = doc.getPage(ordinal);
            requireDraw(page != nullptr && liveBitmaps == 0);
            // Reobserve the actual page about to be dispatched, against the
            // original approved record, while all bitmap paths are still off.
            ObservePage replay;
            Frame replayFrame;
            rgbBitmaps = 0;
            bitmapObjects = 0;
            initialMask = false;
            bitmapClears = 0;
            factsPlanning = true;
            observe(*page, replay);
            const auto pixels = replay.encode(replayFrame, ordinal, std::min(setPixels, documentPixels));
            requireDraw(std::ranges::equal(replayFrame.view(), approved.subspan(offset, pageBytes)));
            requireDraw(pixels <= maxPageRgb / 3 && pixels <= documentRgb / 3 && pixels <= setRgb / 3);
            offset += pageBytes;
            documentPixels -= pixels;
            setPixels -= pixels;
            documentRgb -= 3 * pixels;
            setRgb -= 3 * pixels;

            const auto fault = role == "checked-late" && finished == 1 ? "checked-matrix"sv
                : finished == 0 && role != "checked-late" ? role : ""sv;
            {
                CheckedDraw output(replay, deadline, doc, fault);
                output.run(*page);
                output.writeP6();
            }
            requireDraw(liveBitmaps == 0 && bitmapClears == 2);
            drawArmed = false;
            pageGeometry = {};
            ++finished;
            if (finished == 1 && role == "checked-cancel") {
                requireDraw(std::raise(SIGTERM) == 0);
            }
            if (finished == 1 && role == "checked-deadline") {
                // Advance beyond the fixture grant's two-minute lifetime.
                // The next normal checkpoint still sees the original grant.
                deadline.clockAdvance = 120'000;
            }
        }
        requireDraw(!doc.getPage(pageCount + 1));
    }
    deadline.check();
    requireDraw(offset == approved.size() && liveBitmaps == 0 && !imageBitmap && !drawArmed);
    if (role == "checked-final-cancel") {
        requireDraw(std::raise(SIGTERM) == 0);
    }
    if (role == "checked-extra") {
        requireDraw(write(STDOUT_FILENO, "!", 1) == 1);
    }
    deadline.check();
    _Exit(0);
}
