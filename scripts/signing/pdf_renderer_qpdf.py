"""Verify the qpdf CLI bundle inventory and retain its official release notices."""

import filecmp
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


BUNDLE = Path("/opt/qpdf")
APPIMAGE = "/qpdf.AppImage"
NOTICES = Path("/tmp/qpdf-notices")
EXECUTABLES = ("fix-qdf", "qpdf", "zlib-flate")

# Both Linux ZIPs have the same library names.
LIBRARIES = (
    "libffi.so.8",
    "libgnutls.so.30",
    "libhogweed.so.6",
    "libidn2.so.0",
    "libjpeg.so.8",
    "libnettle.so.8",
    "libp11-kit.so.0",
    "libqpdf.so.30.4.4",
    "libtasn1.so.6",
    "libunistring.so.2",
)
QPDF_LINK = Path("lib/libqpdf.so.30")
QPDF_TARGET = Path("libqpdf.so.30.4.4")
RELEASE_NOTICES = tuple(
    Path("qpdf") / name for name in ("LICENSE.txt", "README-notice.md", "Artistic-LICENSE.txt")
)


class BundleFailure(Exception):
    pass


def compare_bundle(upstream, *, bundle=BUNDLE):
    expected = (
        {Path("bin") / name for name in EXECUTABLES}
        | {Path("lib") / name for name in LIBRARIES}
        | {QPDF_LINK}
    )
    actual = {
        entry.relative_to(bundle) for entry in bundle.rglob("*")
        if entry.is_symlink() or not entry.is_dir()
    }
    if actual != expected:
        raise BundleFailure("archive_members")
    for relative in sorted(expected):
        installed = bundle / relative
        official = upstream / relative
        if relative == QPDF_LINK:
            if any(not entry.is_symlink() or entry.readlink() != QPDF_TARGET for entry in (installed, official)):
                raise BundleFailure("qpdf_soname")
        elif (
            installed.is_symlink() or official.is_symlink()
            or not installed.is_file() or not official.is_file()
            or not filecmp.cmp(installed, official, shallow=False)
        ):
            raise BundleFailure("appimage_members")


def retain_notices(upstream, *, notices=NOTICES):
    for relative in RELEASE_NOTICES:
        official = upstream / "share/doc" / relative
        if (
            official.is_symlink() or not official.is_file() or official.stat().st_size == 0
            or not official.resolve().is_relative_to(upstream)
        ):
            raise BundleFailure(f"notice_{relative.parts[0]}")
        destination = notices / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(official, destination)
    # Ubuntu notices can reference these complete texts by their standard path.
    common = Path("/usr/share/common-licenses")
    if not all((common / name).is_file() for name in ("GPL-2", "GPL-3", "LGPL-2.1", "LGPL-3")):
        raise BundleFailure("common_licences")


def main():
    try:
        with tempfile.TemporaryDirectory(prefix="qpdf-appimage-", dir="/tmp") as directory:
            subprocess.run(
                [APPIMAGE, "--appimage-extract"], cwd=directory,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=30, check=True,
            )
            upstream = Path(directory) / "squashfs-root/usr"
            compare_bundle(upstream)
            retain_notices(upstream)
    except BundleFailure as error:
        print(f"Pinned qpdf bundle qualification failed ({error}).", file=sys.stderr)
        return 1
    except (OSError, subprocess.SubprocessError):
        print("Pinned qpdf bundle qualification failed (appimage_extraction).", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
