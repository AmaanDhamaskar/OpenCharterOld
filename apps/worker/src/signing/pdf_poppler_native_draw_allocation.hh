// SPDX-License-Identifier: AGPL-3.0-or-later
// T210 checked allocation, extended only in the T211 synthetic build.
#pragma once

#include <cstdlib>
#include <new>
#include <unistd.h>

#include "splash/SplashBitmap.h"

namespace opencharter_allocation {
[[noreturn]] inline void deny()
{
    constexpr char diagnostic[] = "Poppler bitmap allocation rejected.\n";
    const auto size = sizeof(diagnostic) - 1;
    std::_Exit(write(STDOUT_FILENO, diagnostic, size) == static_cast<ssize_t>(size) ? 28 : 1);
}

inline bool approvedPage(int width, int height)
{
    return (width == 1 && height == 1) || (width == 14 && (height == 16 || height == 13))
        || (width == 24 && height == 11) || (width == 8 && height == 8);
}

inline int dimension(double extent)
{
    // The private caller independently checks the exact Gfx dimensions and matrix.
    // Reject invalid extents before conversion. In range, keep Splash's rounding.
    if (!(extent == 1 || extent == 8 || extent == 11 || extent == 13 || extent == 14 || extent == 16 || extent == 24)) {
        deny();
    }
    return static_cast<int>(extent + 0.5);
}

inline void checkStorage(const SplashBitmap *bitmap, int width, int height, int pad, int stride, SplashColorMode mode, bool alpha)
{
    if (!bitmap || !bitmap->getDataPtr() || !bitmap->getSeparationList() || bool(bitmap->getAlphaPtr()) != alpha
        || bitmap->getWidth() != width || bitmap->getHeight() != height
        || bitmap->getRowPad() != pad || bitmap->getRowSize() != stride || bitmap->getMode() != mode) {
        deny();
    }
}

inline void checkPage(const SplashBitmap *bitmap, int width, int height, int pad, SplashColorMode mode, bool topDown)
{
    if (!approvedPage(width, height) || pad != 4 || mode != splashModeRGB8 || !topDown) {
        deny();
    }
    const int stride = (3 * width + 3) / 4 * 4;
    checkStorage(bitmap, width, height, pad, stride, mode, true);
}

inline SplashBitmap *makePage(int width, int height, int pad, SplashColorMode mode, bool topDown)
{
    if (!approvedPage(width, height) || pad != 4 || mode != splashModeRGB8 || !topDown) {
        deny();
    }
    auto *bitmap = new (std::nothrow) SplashBitmap(width, height, pad, mode, true, true);
    checkPage(bitmap, width, height, pad, mode, topDown);
    return bitmap;
}

inline SplashBitmap *makeImage(int width, int height, SplashColorMode mode, bool alpha,
                              const std::vector<std::unique_ptr<GfxSeparationColorSpace>> *separations)
{
    // Only the orthogonal, unmasked RGB fixture images reach this site.
    if (width < 1 || width > 25 || height < 1 || height > 25 || mode != splashModeRGB8
        || alpha || !separations || !separations->empty()) {
        deny();
    }
    auto *bitmap = new (std::nothrow) SplashBitmap(width, height, 1, mode, false, true, separations);
    checkStorage(bitmap, width, height, 1, 3 * width, mode, false);
    return bitmap;
}

inline SplashBitmap *makeInitialMask(const SplashBitmap *page)
{
    checkPage(page, 1, 1, 4, splashModeRGB8, true);
    static_assert(splashAASize == 4);
    auto *mask = new (std::nothrow) SplashBitmap(4, 4, 1, splashModeMono1, false);
    checkStorage(mask, 4, 4, 1, 1, splashModeMono1, false);
    return mask;
}
}
