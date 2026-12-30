# SPDX-License-Identifier: AGPL-3.0-or-later
"""Apply and verify the reviewed T210 source change in an extracted Debian tree."""

import hashlib
from pathlib import Path
import sys


HEADER = "pdf_poppler_native_allocation.hh"
HEADER_PIN = "fd4d5713add420aba0811abb122172917314106597d8f9554ede0fd9149d4c13"
FILES = {
    "poppler/SplashOutputDev.cc": (
        "f551d09a1dce5dda5787cc66305714259a0ba24766a765cbbcd9af27cc0cd741",
        "f16cb189be124f9597ba2182412cc82d61a2ae3d9146fcc3ba9c845e5114e129",
    ),
    "splash/SplashBitmap.cc": (
        "206d9f4a6e5bb9054e7ef769d3b0fa3e9332b0f2c65ba062fe40f922d80ef7f0",
        "8fd89a015edf46c5c3f89a44a34e584d3985177f61ee7cd36597f152ebc22302",
    ),
    "splash/Splash.cc": (
        "dbf3dcafa042348499ccefba4dd586979b7080ffa7064901a7ecebfc4c9fe27c",
        "391f31a4cdc51913abe0e9f30c23cbe03ce400305d9c6fe7d3a2d99854ed30d9",
    ),
}


def check(condition):
    if not condition:
        raise ValueError("Poppler allocation source pins or anchors disagreed.")


def locate(source, anchor):
    check(source.count(anchor) == 1)
    return source.index(anchor)


def replace_span(source, start, stop, replacement):
    begin = locate(source, start)
    end = begin + locate(source[begin:], stop)
    return source[:begin] + replacement + source[end:]


def replace_section(source, start, stop, edit):
    begin = locate(source, start)
    end = locate(source, stop)
    check(begin < end)
    return source[:begin] + edit(source[begin:end]) + source[end:]


def output_device(source):
    source = replace_section(
        source, "SplashOutputDev::SplashOutputDev(", "void SplashOutputDev::setupScreenParams",
        lambda body: replace_span(
            body, "    bitmap = new SplashBitmap(1, 1,", "\n    splash = new Splash(",
            "    bitmap = opencharter_allocation::makePage(1, 1, bitmapRowPad, colorMode, bitmapTopDown);",
        ),
    )
    return replace_section(
        source, "void SplashOutputDev::startPage(", "void SplashOutputDev::endPage(", start_page,
    )


def start_page(body):
    body = replace_span(
        body, "    if (state) {\n        setupScreenParams(",
        "    SplashThinLineMode thinLineMode = splashThinLineDefault;\n", """    if (!state) {
        opencharter_allocation::deny();
    }
    setupScreenParams(state->getHDPI(), state->getVDPI());
    w = opencharter_allocation::dimension(state->getPageWidth());
    h = opencharter_allocation::dimension(state->getPageHeight());
    if (!opencharter_allocation::approvedPage(w, h)) {
        opencharter_allocation::deny();
    }

    if (!bitmap) {
        opencharter_allocation::deny();
    }
    opencharter_allocation::checkPage(bitmap, bitmap->getWidth(), bitmap->getHeight(), bitmapRowPad, colorMode, bitmapTopDown);
    SplashBitmap *next = bitmap;
    if (w != bitmap->getWidth() || h != bitmap->getHeight()) {
        next = opencharter_allocation::makePage(w, h, bitmapRowPad, colorMode, bitmapTopDown);
    }
""",
    )
    return replace_span(
        body, "    if (!bitmap || w != bitmap->getWidth()",
        "    splash = new Splash(bitmap, vectorAntialias, &screenParams);\n", """    if (next != bitmap) {
        delete bitmap;
        bitmap = next;
    }
""",
    )


def splash(source):
    return replace_section(
        source,
        "Splash::Splash(SplashBitmap *bitmapA, bool vectorAntialiasA, SplashScreenParams *screenParams)",
        "Splash::Splash(SplashBitmap *bitmapA, bool vectorAntialiasA, SplashScreen *screenA)",
        lambda body: replace_span(
            body, "        aaBuf = new SplashBitmap(", "\n        for (i = 0;",
            "        aaBuf = opencharter_allocation::makeInitialMask(bitmap);",
        ),
    )


def splash_bitmap(source):
    return replace_span(
        source, "    separationList = new std::vector", "    if (separationListA != nullptr)", """    using BitmapSeparations = std::vector<std::unique_ptr<GfxSeparationColorSpace>>;
    separationList = new (std::nothrow) BitmapSeparations;
    if (!separationList) {
        opencharter_allocation::deny();
    }
""",
    )


EDITS = {
    "poppler/SplashOutputDev.cc": output_device,
    "splash/SplashBitmap.cc": splash_bitmap,
    "splash/Splash.cc": splash,
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def transform(name, original):
    before, after = FILES[name]
    check(digest(original) == before)
    source = original.decode("utf-8")
    config = "#include <config.h>\n"
    offset = locate(source, config) + len(config)
    source = source[:offset] + f'#include "{HEADER}"\n\n' + source[offset:]
    updated = EDITS[name](source).encode("utf-8")
    check(digest(updated) == after)
    return updated


def patch(source, helpers):
    header = helpers.read_bytes()
    check(digest(header) == HEADER_PIN)
    updated = {name: transform(name, (source / name).read_bytes()) for name in FILES}
    for name, contents in updated.items():
        (source / name).write_bytes(contents)
    with (source / HEADER).open("xb") as target:
        target.write(header)
    print(f"{HEADER_PIN}  {HEADER}")
    for name, (_, after) in FILES.items():
        print(f"{after}  {name}")


if __name__ == "__main__":
    try:
        _, extracted, helpers = sys.argv
        patch(Path(extracted), Path(helpers))
    except (KeyError, OSError, ValueError):
        sys.exit("Poppler allocation source modification rejected.")
