"""Stage only the verified upstream inputs for the private renderer build."""

import argparse
import hashlib
import os
from pathlib import Path
import shutil
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_pins import ARCHITECTURES, QPDF, WHEELS
from pdf_inspector_qualification import (
    CURL, QualificationFailure, check_host, install_wheel_files, require_bounded_curl, run,
)


# Debian Official Images trixie-20261218-slim, native OCI rootfs layers.
DEBIAN = {
    "x86_64": (
        "487d9833dca11a746bb161bf9c7d7277a17c41b3", 29929815,
        "95e67d9a68c49a4851abf3fb57c4ce47e2062edebb16dd0a4bd711b40f37a13b",
    ),
    "aarch64": (
        "c6456e3451089a15330de6fa33c75d47fa1ef247", 30284291,
        "9ecb652be573c707bd41b8b97f2597c2edd52a5ca421b966f5c8fc8a118ba6ed",
    ),
}
PYTHON = {
    "x86_64": (
        "x64", 111537528,
        "ded22299dc644bb22b77e27ab224515d19b8488b8bae5693b1504c1fe0926636",
    ),
    "aarch64": (
        "arm64", 109782635,
        "f6f26630891d5a650add41f63b3a080bfae99a60c178c564cedc2d6440081f5e",
    ),
}
QPDF_CLI = {
    "x86_64": (4050369, "97a6a97d983827e9e89694b02936c41bd832af0646a7dd0058825cb4f6da4f04"),
    "aarch64": (3881532, "4c727247c38776f1ba154322542e6c5f6b083a3dbfcbf61863d7fd3b570e328c"),
}
# The companion AppImages carry the notices omitted from the CLI ZIPs.
QPDF_APPIMAGE = {
    "x86_64": (9988600, "5f86501504079ce9dd3b63bbb8ad95a24a51e6b4bbb5760a98accd32811d3ab3"),
    "aarch64": (9701896, "bd7a2db661f3c5f03b9eb2828bdfd44cfbb885ca87cc642d1091eb33c2ee8b12"),
}
SOURCE = Path(__file__).resolve().parent


def fetch(url, target, size, digest, *, release=False):
    redirects = ["--location", "--max-redirs", "1", "--proto-redir", "=https"] if release else []
    outcome = run([
        CURL, "-q", "--fail", "--silent", "--proto", "=https", "--noproxy", "*",
        "--connect-timeout", "10", "--max-time", "30", "--retry", "2", "--retry-max-time", "45",
        "--max-filesize", str(size),
        *redirects, "--output", target, url,
    ], target.parent, f"Pinned {target.name} download failed.", seconds=78, offline=False,
        expected=(0, 6, 7, 18, 22, 28, 35, 47, 56, 60, 63))
    if outcome:
        raise QualificationFailure(f"Pinned {target.name} download failed (curl {outcome}).")
    with target.open("rb") as archive:
        if target.stat().st_size != size or hashlib.file_digest(archive, "sha256").hexdigest() != digest:
            raise QualificationFailure(f"Pinned {target.name} integrity check failed.")


def stage(work, architecture):
    require_bounded_curl(work)
    revision, size, digest = DEBIAN[architecture]
    fetch(
        "https://raw.githubusercontent.com/debuerreotype/docker-debian-artifacts/"
        f"{revision}/trixie/slim/oci/blobs/rootfs.tar.gz",
        work / "base.tar.gz", size, digest,
    )
    asset_arch, size, digest = PYTHON[architecture]
    fetch(
        "https://github.com/actions/python-versions/releases/download/3.14.11-48195171397/"
        f"python-3.14.11-linux-24.04-{asset_arch}.tar.gz",
        work / "python.tar.gz", size, digest, release=True,
    )
    size, digest = QPDF_CLI[architecture]
    bundle = work / "qpdf.zip"
    fetch(
        f"https://github.com/qpdf/qpdf/releases/download/v{QPDF}/qpdf-{QPDF}-bin-linux-{architecture}.zip",
        bundle, size, digest, release=True,
    )
    qpdf = work / "qpdf"
    run(["/usr/bin/unzip", "-q", bundle, "-d", qpdf], work, "Pinned qpdf extraction failed.")
    bundle.unlink()

    size, digest = QPDF_APPIMAGE[architecture]
    appimage = work / "qpdf.AppImage"
    fetch(
        f"https://github.com/qpdf/qpdf/releases/download/v{QPDF}/qpdf-{QPDF}-{architecture}.AppImage",
        appimage, size, digest, release=True,
    )
    appimage.chmod(0o555)

    wheelhouse = work / "wheels"
    wheelhouse.mkdir()
    install_wheel_files(architecture, wheelhouse, work).rename(wheelhouse / "requirements.txt")
    (work / "qpdf-library").write_text(WHEELS[("pikepdf", architecture)].qpdf_library, encoding="ascii")
    for name in (
        "pdf_renderer.Dockerfile",
        "pdf_renderer_fonts.conf",
        "pdf_renderer_probe.py",
        "pdf_renderer_qpdf.py",
        "pdf_inspector_pins.py",
        "pdf_inspector_probe.py",
    ):
        shutil.copyfile(SOURCE / name, work / name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("architecture", choices=ARCHITECTURES)
    options = parser.parse_args()
    try:
        architecture, _ = check_host(options.architecture)
        work = options.directory.resolve(strict=True)
        os.umask(0o077)
        stage(work, architecture)
    except QualificationFailure as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, ValueError):
        print("Could not stage the renderer build inputs.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
