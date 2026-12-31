"""Stage only the verified upstream inputs for the private renderer build."""

import argparse
import hashlib
import os
import re
from pathlib import Path
import shutil
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_pins import ARCHITECTURES, QPDF, RELEASE_PILLOW_SHA256, WHEELS
from pdf_inspector_qualification import (
    CURL, READELF, QualificationFailure, check_host, install_wheel_files, require_bounded_curl, run,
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
# The signed Ubuntu 22.04 snapshot package indices identify these assets.
# Each ELF's GNU build ID also matches the corresponding bundled library.
UBUNTU_SNAPSHOT = "https://snapshot.ubuntu.com/ubuntu/20261220T230000Z"
UBUNTU_ARCH = {"x86_64": "amd64", "aarch64": "arm64"}
UBUNTU_ARCHIVE = {
    "x86_64": "https://archive.ubuntu.com/ubuntu",
    "aarch64": "https://ports.ubuntu.com/ubuntu-ports",
}
UBUNTU_NOTICES = (
    (
        "libffi8", "libffi.so.8", "libf/libffi", "3.4.2-4",
        {
            "x86_64": (22326, "b4f88c91fa6f4c942097be6abfc365fb133c5e147640168cbb7704fd855eac10"),
            "aarch64": (21338, "a0cdf938e8da19bd2252c681f80268609a32d06496a1f8d0ebe1fa41debec697"),
        },
    ),
    (
        "libgnutls30", "libgnutls.so.30", "g/gnutls28", "3.7.3-4ubuntu1.9",
        {
            "x86_64": (971454, "65e08f0b5d1e620cc5cc9478cd1035f83ea752a6fae23141afd2d111a8f6c555"),
            "aarch64": (926354, "cce4bf33fa79446ddee42a992e569f12a57c1a6f8916a2e8349249be0f7ad655"),
        },
    ),
    (
        "libhogweed6", "libhogweed.so.6", "n/nettle", "3.7.3-1build2",
        {
            "x86_64": (199324, "2402ac51ebc760799b01f3fd4933126c5eb446e5b043832601fb589f5e50c363"),
            "aarch64": (197036, "844e5d093dd3982a85c134d47a9e22b129123fb817eb3eea96e936805b0f5170"),
        },
    ),
    (
        "libidn2-0", "libidn2.so.0", "libi/libidn2", "2.3.2-2build1",
        {
            "x86_64": (66396, "bc935e1871aa4a75d3f4ff549af32b7316aecfbea2200d85055878767b8398c8"),
            "aarch64": (66964, "aeb29cc8deedc0710a97e44088ef0271dfe1197e77c0a0fc0c5602e14aeb938f"),
        },
    ),
    (
        "libjpeg-turbo8", "libjpeg.so.8", "libj/libjpeg-turbo", "2.1.2-0ubuntu1",
        {
            "x86_64": (134436, "bb9538fa94f06bf6b7907105439f0a0a30e3ec27030832820a6c2cc2dc6578a8"),
            "aarch64": (129240, "1c47447261097e6a2105f4ae6f0bf2c7b1e8c6b8209c8ea40286c69c20f43818"),
        },
    ),
    (
        "libnettle8", "libnettle.so.8", "n/nettle", "3.7.3-1build2",
        {
            "x86_64": (158864, "6da09e685e5587f8873f662b007de45f75424fb33d2c4a51837380e683d33c7e"),
            "aarch64": (169784, "bcd667d9a51c2474f7ffc52807ab4a24f8b877b6da1a6f5b75e50e48ec4d634a"),
        },
    ),
    (
        "libp11-kit0", "libp11-kit.so.0", "p/p11-kit", "0.24.0-6ubuntu0.1",
        {
            "x86_64": (252086, "9d949950970a062a81051a78ec4075b8dba608f063afaa5c8752a612d139a9b5"),
            "aarch64": (231238, "0cfad0790be90ccb56de67e6c58a67d73e4769028eb19a2c0d799fa19478c2ff"),
        },
    ),
    (
        "libtasn1-6", "libtasn1.so.6", "libt/libtasn1-6", "4.18.0-4ubuntu0.2",
        {
            "x86_64": (43618, "a0903b4fae3ac2548a22d8822382e6d23586e42196d83ff67e82df36cd39fc6c"),
            "aarch64": (43202, "d9f0ed3ca0cb86f6116bb59388aea92b021c05797b4fba7451a2fed594cb1e1e"),
        },
    ),
    (
        "libunistring2", "libunistring.so.2", "libu/libunistring", "1.0-1",
        {
            "x86_64": (553602, "988fb59de6a0a313844277e8a6e45d3dc16f5ea75a603a46b16b936426f0ac65"),
            "aarch64": (543770, "59e4af5c1fac70d1fbc19f3c732331ace8449f1f7112887e7b56b8370bd8942b"),
        },
    ),
)
SOURCE = Path(__file__).resolve().parent


def fetch(url, target, size, digest, *, release=False, archive_url=None):
    redirects = ["--location", "--max-redirs", "1", "--proto-redir", "=https"] if release else []
    outcome = run([
        CURL, "-q", "--fail", "--silent", "--proto", "=https", "--noproxy", "*",
        "--connect-timeout", "10", "--max-time", "30", "--retry", "2", "--retry-max-time", "45",
        "--max-filesize", str(size),
        *redirects, "--output", target, url,
    ], target.parent, f"Pinned {target.name} download failed.", seconds=78, offline=False,
        expected=(0, 6, 7, 18, 22, 28, 35, 47, 56, 60, 63))
    if outcome == 22 and archive_url is not None:
        # Only the notice download can retry at an official Ubuntu archive.
        # The original length and digest still apply to the downloaded file.
        fetch(archive_url, target, size, digest)
        return
    if outcome:
        raise QualificationFailure(f"Pinned {target.name} download failed (curl {outcome}).")
    with target.open("rb") as archive:
        if target.stat().st_size != size or hashlib.file_digest(archive, "sha256").hexdigest() != digest:
            raise QualificationFailure(f"Pinned {target.name} integrity check failed.")


def build_id(path, work):
    notes = run([READELF, "-n", path], work, "Could not inspect the qpdf library build ID.", capture=True)
    match = re.search(rb"Build ID: ([0-9a-f]{40})\b", notes)
    if not match:
        raise QualificationFailure("A qpdf library build ID was absent.")
    return match[1]


def stage_ubuntu_notices(work, architecture, qpdf):
    notices = work / "qpdf-notices"
    notices.mkdir()
    notices.chmod(0o755)
    with tempfile.TemporaryDirectory(prefix="ubuntu-notices-", dir=work.parent) as directory:
        scratch = Path(directory)
        for package, library, pool, revision, assets in UBUNTU_NOTICES:
            size, digest = assets[architecture]
            filename = f"{package}_{revision}_{UBUNTU_ARCH[architecture]}.deb"
            archive = scratch / (package + ".deb")
            location = f"pool/main/{pool}/{filename}"
            fetch(f"{UBUNTU_SNAPSHOT}/{location}", archive, size, digest,
                  archive_url=f"{UBUNTU_ARCHIVE[architecture]}/{location}")
            extracted = scratch / package
            run(
                ["/usr/bin/dpkg-deb", "-x", archive, extracted], scratch,
                "Pinned Ubuntu qpdf notice package extraction failed.",
            )
            original = list(extracted.rglob(library))
            if (
                len(original) != 1 or not original[0].is_file()
                or not original[0].resolve().is_relative_to(extracted)
                or build_id(original[0], scratch) != build_id(qpdf / "lib" / library, scratch)
            ):
                raise QualificationFailure("A bundled qpdf library did not match its Ubuntu package build ID.")
            copyright_file = extracted / "usr/share/doc" / package / "copyright"
            if (
                not copyright_file.is_file() or copyright_file.stat().st_size == 0
                or not copyright_file.resolve().is_relative_to(extracted)
            ):
                raise QualificationFailure("A pinned Ubuntu qpdf library copyright notice was absent.")
            target = notices / package
            target.mkdir()
            target.chmod(0o755)
            target = target / "copyright"
            shutil.copyfile(copyright_file, target)
            target.chmod(0o444)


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
    stage_ubuntu_notices(work, architecture, qpdf)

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
        "pdf_renderer_controls.py",
        "pdf_renderer_qpdf.py",
        "pdf_qpdf_native_syntax_fixtures.py",
        "pdf_inspector_pins.py",
        "pdf_inspector_probe.py",
        "pdf_inspector_frame_controls.py",
        "pdf_inspector_preflight_controls.py",
    ):
        shutil.copyfile(SOURCE / name, work / name)
    inspector = SOURCE.parents[1] / "apps/worker/src/signing"
    for name in (
        "pdf_inspector_frame.py",
        "pdf_inspector_preflight.py",
        "pdf_inspector_projection.py",
        "pdf_inspector_agreement.py",
        "pdf_standard_renderer.py",
        "pdf_poppler_native_raster.py",
    ):
        shutil.copyfile(inspector / name, work / name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("architecture", choices=ARCHITECTURES)
    parser.add_argument("--release", action="store_true", help="Require a qualified lock before staging.")
    options = parser.parse_args()
    try:
        if options.release and RELEASE_PILLOW_SHA256 != {
            architecture: WHEELS[("pillow", architecture)].sha256 for architecture in ARCHITECTURES
        }:
            raise QualificationFailure("Release staging blocked: Pillow remediation is unqualified.")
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
