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


def measure_ubuntu_packages(work, architecture, qpdf):
    import re
    from pdf_inspector_qualification import READELF

    packages = {
        "libffi8": "libffi.so.8",
        "libgnutls30": "libgnutls.so.30",
        "libhogweed6": "libhogweed.so.6",
        "libidn2-0": "libidn2.so.0",
        "libjpeg-turbo8": "libjpeg.so.8",
        "libnettle8": "libnettle.so.8",
        "libp11-kit0": "libp11-kit.so.0",
        "libtasn1-6": "libtasn1.so.6",
        "libunistring2": "libunistring.so.2",
    }
    apt_arch = "arm64" if architecture == "aarch64" else "amd64"
    snapshot = "https://snapshot.ubuntu.com/"
    archives = ("ubuntu-ports", "ubuntu") if apt_arch == "arm64" else ("ubuntu",)
    stamp = "20261220T230000Z"
    apt_root = work / "apt"
    apt_root.mkdir()
    lists = apt_root / "lists"
    lists.mkdir()
    sources = apt_root / "sources.list"
    options = [
        "-o", f"Dir::Etc::sourcelist={sources}", "-o", "Dir::Etc::sourceparts=-",
        "-o", f"Dir::State::lists={lists}", "-o", "Dir::State::status=/dev/null",
        "-o", "Dir::Cache::pkgcache=", "-o", "Dir::Cache::srcpkgcache=",
        "-o", "Acquire::Retries=1", "-o", "Acquire::https::Timeout=18",
        "-o", "Acquire::Languages=none", "-o", "APT::Update::Error-Mode=any",
    ]
    for archive in archives:
        url = f"{snapshot}{archive}/{stamp}/"
        sources.write_text("".join(
            f"deb [arch={apt_arch} check-valid-until=no signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] "
            f"{url} {suite} main\n"
            for suite in ("jammy", "jammy-updates", "jammy-security")
        ), encoding="ascii")
        result = run(
            ["/usr/bin/apt-get", *options, "update"], apt_root,
            "Ubuntu snapshot indexing did not complete.", seconds=100, offline=False, expected=(0, 100),
        )
        if result == 0:
            break
    else:
        raise QualificationFailure("Official Ubuntu snapshot package indices unavailable.")

    def build_id(path):
        result = run([READELF, "-n", path], apt_root, "Ubuntu package build ID unavailable.", capture=True)
        return re.search(rb"Build ID: ([0-9a-f]+)", result).group(1).decode("ascii")

    for package, library in packages.items():
        record = run(
            ["/usr/bin/apt-cache", *options, "show", "--no-all-versions", package],
            apt_root, "Ubuntu snapshot package metadata unavailable.", capture=True,
        ).decode("ascii", errors="replace")
        fields = dict(line.split(": ", 1) for line in record.splitlines() if re.match(r"^[A-Za-z0-9-]+: ", line))
        path, size, sha = (fields[key] for key in ("Filename", "Size", "SHA256"))
        if not re.fullmatch(r"pool/main/[A-Za-z0-9+./_~%-]+[.]deb", path):
            raise QualificationFailure("Unexpected Ubuntu archive path.")
        asset = apt_root / (package + ".deb")
        fetch(url + path, asset, int(size), sha)
        extracted = apt_root / package
        run(["/usr/bin/dpkg-deb", "-x", asset, extracted], apt_root, "Ubuntu package extraction failed.")
        matching = list(extracted.rglob(library))
        if len(matching) != 1:
            raise QualificationFailure("Ubuntu package library member unavailable.")
        upstream_id = build_id(qpdf / "lib" / library)
        package_id = build_id(matching[0])
        copyright_file = extracted / "usr/share/doc" / package / "copyright"
        data = copyright_file.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        print(
            f"Renderer Ubuntu package {package} {fields['Version']} {size} {sha} {archive} "
            f"{path} {upstream_id} {package_id} {len(data)} {digest}.",
            flush=True,
        )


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
    measure_ubuntu_packages(work, architecture, qpdf)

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
