# SPDX-License-Identifier: AGPL-3.0-or-later
"""Extend only the already verified T210 source build for the T211 fixtures."""

from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_poppler_native_allocation import HEADER, HEADER_PIN, check, digest


HELPER_PIN = "c5c47844c853120be9c0984cbdd16f227b7b49b789f7571167607cd1cf86b0d9"
SPLASH_BEFORE = "391f31a4cdc51913abe0e9f30c23cbe03ce400305d9c6fe7d3a2d99854ed30d9"
SPLASH_AFTER = "85f3f46590c42849d26be9647ef821993727a6944b5e5723a2371086c1b070be"
OLD = b"dest = new SplashBitmap(scaledWidth, scaledHeight, 1, srcMode, srcAlpha, true, bitmap->getSeparationList());"
NEW = b"dest = opencharter_allocation::makeImage(scaledWidth, scaledHeight, srcMode, srcAlpha, bitmap->getSeparationList());"


def patch(source, helpers):
    header = source / HEADER
    splash = source / "splash/Splash.cc"
    helper_bytes = helpers.read_bytes()
    original = splash.read_bytes()
    check(digest(header.read_bytes()) == HEADER_PIN and digest(helper_bytes) == HELPER_PIN)
    check(digest(original) == SPLASH_BEFORE and original.count(OLD) == 1)
    modified = original.replace(OLD, NEW)
    check(digest(modified) == SPLASH_AFTER)
    header.write_bytes(helper_bytes)
    splash.write_bytes(modified)
    print(f"{HELPER_PIN}  T211 {HEADER}")
    print(f"{SPLASH_AFTER}  T211 splash/Splash.cc")


if __name__ == "__main__":
    try:
        _, extracted, helpers = sys.argv
        patch(Path(extracted), Path(helpers))
    except (OSError, ValueError):
        sys.exit("Poppler checked draw source modification rejected.")
