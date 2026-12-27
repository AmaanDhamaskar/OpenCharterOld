"""Qualify the pinned PDF inspector with synthetic PDFs in disposable Linux scratch."""

import argparse
import ctypes
from dataclasses import replace
import ensurepip
import errno
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import resource
import signal
import subprocess
import sys
import sysconfig
import tempfile
from zipfile import BadZipFile, ZipFile


DIRECTORY = Path(__file__).resolve().parent
sys.path.insert(0, str(DIRECTORY))

from pdf_inspector_pins import (  # noqa: E402
    ARCHITECTURES, CPYTHON, LXML_SCHEMA, LXML_SKELETON, LXML_SKELETON_STYLESHEETS,
    MIN_GLIBC, NOTICES, PIP, QPDF, VERSIONS, WHEELS,
)


CURL = "/usr/bin/curl"
READELF = "/usr/bin/readelf"
PROBE = DIRECTORY / "pdf_inspector_probe.py"
MIB = 1024 * 1024
PILLOW_LIBRARIES = {
    "libXau", "libavif", "libbrotlicommon", "libbrotlidec", "libfreetype",
    "libharfbuzz", "libjpeg", "liblcms2", "liblzma", "libopenjp2", "libpng16",
    "libsharpyuv", "libtiff", "libwebp", "libwebpdemux", "libwebpmux",
    "libxcb", "libzstd",
}
PILLOW_SBOM_COMPONENTS = {
    "FreeType": "2.14.3",
    "FriBiDi": "1.0.17",
    "HarfBuzz": "14.5.0",
    "Little CMS 2": "2.19.1",
    "OpenJPEG": "2.5.4",
    "fribidi-shim": "1.x",
    "libavif": "1.4.2",
    "libimagequant": "4.4.1",
    "libjpeg / libjpeg-turbo": "3.2.0",
    "libtiff": "4.7.2",
    "libwebp": "1.6.0",
    "libxcb": "1.17.0",
    "pybind11": None,
    "pythoncapi_compat": None,
    "raqm": "0.11.0",
    "zlib": "2.3.3",
    **dict.fromkeys((
        "PIL._avif", "PIL._imaging", "PIL._imagingcms", "PIL._imagingft", "PIL._imagingmath",
        "PIL._imagingmorph", "PIL._imagingtk", "PIL._webp",
    ), VERSIONS["pillow"]),
}
PILLOW_SBOM_REQUIRED_LICENCES = {
    "FriBiDi": "LGPL-2.1-or-later", "fribidi-shim": "MIT-CMU",
    "pythoncapi_compat": "0BSD", "raqm": "MIT", "zlib": "Zlib",
}


class QualificationFailure(Exception):
    """The message is safe for a public qualification report."""


def check_host(expected_architecture):
    if (
        sys.platform != "linux"
        or sys.implementation.name != "cpython"
        or sys.version_info[:3] != CPYTHON
        or sys.version_info.releaselevel != "final"
        or getattr(sys, "_is_gil_enabled", lambda: False)() is not True
        or sys.abiflags != ""
        or ensurepip.version() != PIP
    ):
        raise QualificationFailure("Expected the pinned standard CPython and bundled pip.")
    libc = os.confstr("CS_GNU_LIBC_VERSION")
    match = re.fullmatch(r"glibc (\d+)\.(\d+)", libc or "")
    if match is None or tuple(map(int, match.groups())) < MIN_GLIBC:
        raise QualificationFailure("Expected Linux with glibc 2.28 or newer.")
    if (
        os.geteuid() == 0 or platform.machine() not in ARCHITECTURES
        or (expected_architecture and platform.machine() != expected_architecture)
    ):
        raise QualificationFailure("Expected an unprivileged native qualification runner.")
    return platform.machine(), libc


def disable_network():
    # libseccomp selects the native syscall numbers on both supported architectures.
    seccomp = ctypes.CDLL("libseccomp.so.2")
    seccomp.seccomp_init.argtypes = (ctypes.c_uint32,)
    seccomp.seccomp_init.restype = ctypes.c_void_p
    seccomp.seccomp_syscall_resolve_name.argtypes = (ctypes.c_char_p,)
    seccomp.seccomp_rule_add.argtypes = (
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint,
    )
    seccomp.seccomp_load.argtypes = (ctypes.c_void_p,)
    seccomp.seccomp_release.argtypes = (ctypes.c_void_p,)
    allow = 0x7FFF0000  # SCMP_ACT_ALLOW
    deny = 0x00050000 | errno.EPERM  # SCMP_ACT_ERRNO(EPERM)
    context = seccomp.seccomp_init(allow)
    if not context:
        raise OSError("seccomp initialization failed")
    try:
        for syscall in (b"socket", b"socketpair", b"io_uring_setup"):
            number = seccomp.seccomp_syscall_resolve_name(syscall)
            if number < 0 or seccomp.seccomp_rule_add(context, deny, number, 0) != 0:
                raise OSError("seccomp rule failed")
        if seccomp.seccomp_load(context) != 0:
            raise OSError("seccomp activation failed")
    finally:
        seccomp.seccomp_release(context)


def restrict_child(offline):
    libc = ctypes.CDLL(None)
    if libc.prctl(38, 1, 0, 0, 0) != 0:  # PR_SET_NO_NEW_PRIVS
        raise OSError("no_new_privs failed")
    for kind, limit in (
        (resource.RLIMIT_CORE, 0), (resource.RLIMIT_CPU, 25),
        (resource.RLIMIT_AS, 1024 * MIB), (resource.RLIMIT_FSIZE, 128 * MIB),
        (resource.RLIMIT_NOFILE, 64),
    ):
        resource.setrlimit(kind, (limit, limit))
    if offline:
        disable_network()


def run(command, work, failure, *, seconds=20, expected=0, offline=True, capture=False):
    env = {
        "PATH": "/usr/bin:/bin",
        "HOME": str(work),
        "TMPDIR": str(work),
        "XDG_CACHE_HOME": str(work / "cache"),
        "PIP_CONFIG_FILE": os.devnull,
        "LC_ALL": "C",
    }
    try:
        with subprocess.Popen(
            command, cwd=work, env=env, close_fds=True, start_new_session=True,
            stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
            preexec_fn=lambda: restrict_child(offline),
        ) as child:
            try:
                stdout, _ = child.communicate(timeout=seconds)
            finally:
                if child.poll() is None:
                    os.killpg(child.pid, signal.SIGKILL)
                    child.wait()
    except (OSError, subprocess.SubprocessError) as error:
        raise QualificationFailure(failure) from error
    expected_codes = expected if isinstance(expected, tuple) else (expected,)
    if child.returncode not in expected_codes:
        raise QualificationFailure(failure)
    return stdout if capture else child.returncode


def require_bounded_curl(work):
    failure = "Qualification requires curl and libcurl 8.4 or newer."
    banner = run([CURL, "-q", "--version"], work, failure, offline=False, capture=True)
    versions = re.match(
        rb"curl (\d+\.\d+\.\d+) \([^\r\n]+\) libcurl/(\d+\.\d+\.\d+)(?=\s|$)",
        banner,
    )
    if versions is None or any(
        tuple(map(int, version.split(b"."))) < (8, 4, 0) for version in versions.groups()
    ):
        raise QualificationFailure(failure)


class WheelHashMismatch(QualificationFailure):
    pass


def verify_wheel(path, pin):
    if path.stat().st_size != pin.size:
        raise QualificationFailure("A wheel byte count did not match the lock.")
    with path.open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    if digest != pin.sha256:
        raise WheelHashMismatch("A wheel SHA-256 did not match the lock.")


def check_pillow_wheel(archive, members, dist_info):
    libraries = {
        member.removeprefix("pillow.libs/").split("-", 1)[0]
        for member in members if member.startswith("pillow.libs/") and not member.endswith("/")
    }
    if libraries != PILLOW_LIBRARIES:
        raise QualificationFailure("Pillow shared-library inventory differs from the documented inventory.")

    sbom_path = f"{dist_info}sboms/pillow-{VERSIONS['pillow']}.cdx.json"
    sboms = [member for member in archive.infolist() if member.filename == sbom_path]
    if len(sboms) != 1 or sboms[0].file_size > MIB:
        raise QualificationFailure("Expected one bounded Pillow release SBOM in the wheel.")
    try:
        components = json.loads(archive.read(sboms[0]))["components"]
        versions = {component["name"]: component.get("version") for component in components}
        licences = {
            component["name"]: {item["license"]["id"] for item in component["licenses"] if "license" in item}
            for component in components
        }
    except (AttributeError, KeyError, TypeError, ValueError) as error:
        raise QualificationFailure("Could not read the expected Pillow wheel SBOM.") from error
    if versions != PILLOW_SBOM_COMPONENTS or len(components) != len(versions):
        raise QualificationFailure("Pillow release SBOM differs from the documented component inventory.")
    if any(licence not in licences[name] for name, licence in PILLOW_SBOM_REQUIRED_LICENCES.items()):
        raise QualificationFailure("Pillow release SBOM is missing a required dependency licence.")

    notice = archive.getinfo(f"{dist_info}licenses/LICENSE")
    if notice.file_size > MIB or b"\nraqm\n" not in archive.read(notice).lower():
        raise QualificationFailure("Expected the Raqm notice in the combined Pillow licence.")


def install_wheel_files(architecture, wheelhouse, work):
    require_bounded_curl(work)
    lines = []
    for name, version in VERSIONS.items():
        pin = WHEELS[(name, "all" if name == "packaging" else architecture)]
        path = wheelhouse / pin.filename
        run([
            CURL, "-q", "--fail", "--silent", "--proto", "=https", "--noproxy", "*",
            "--connect-timeout", "8", "--max-time", "25", "--max-filesize", str(pin.size),
            "--output", path, pin.url,
        ], work, f"Could not download the pinned {name} wheel.", seconds=28, offline=False)
        verify_wheel(path, pin)
        if name == "pikepdf":
            try:
                verify_wheel(path, replace(pin, sha256="0" * 64))
            except WheelHashMismatch:
                pass
            else:
                raise QualificationFailure("Wheel hash rejection control failed.")
        dist_info = f"{name}-{version}.dist-info/"
        with ZipFile(path) as archive:
            members = set(archive.namelist())
            if any(f"{dist_info}licenses/{notice}" not in members for notice in NOTICES[name]):
                raise QualificationFailure(f"Expected wheel notices are missing for {name}.")
            if name == "pikepdf":
                libraries = {
                    member for member in members
                    if member.startswith("pikepdf.libs/") and not member.endswith("/")
                }
                if pin.qpdf_library not in libraries or len(libraries) != 2 or not any(
                    re.fullmatch(r"pikepdf\.libs/libjpeg-[0-9a-f]+\.so\.[0-9.]+", member)
                    for member in libraries - {pin.qpdf_library}
                ):
                    raise QualificationFailure("Pikepdf native library inventory differs from the wheel lock.")
            if name == "pillow":
                check_pillow_wheel(archive, members, dist_info)
            if name == "lxml" and not {LXML_SCHEMA, *(
                f"{LXML_SKELETON}/{file}" for file in LXML_SKELETON_STYLESHEETS
            )} <= members:
                raise QualificationFailure("Expected lxml schema and skeleton resources are missing.")
        lines.append(f"{name}=={version} --hash=sha256:{pin.sha256}")
    requirements = work / "requirements.txt"
    requirements.write_text("\n".join(lines) + "\n", encoding="ascii")
    return requirements


def smoke(python, architecture, work):
    library = WHEELS[("pikepdf", architecture)].qpdf_library
    command = [python, "-IB", "-W", "error", PROBE, library]
    run([*command, QPDF, "clean"], work, "Pinned inspector rejected the clean fixture.")
    run([*command, QPDF, "malformed"], work, "Malformed fixture control failed.", expected=3)
    run([*command, QPDF, "warning"], work, "Syntax warning control failed.", expected=4)
    run([*command, "0.0.0", "clean"], work, "Native qpdf identity control failed.", expected=2)

    site = work / "venv/lib/python3.14/site-packages"
    distribution = site / f"packaging-{VERSIONS['packaging']}.dist-info"
    expected = distribution / "METADATA"
    metadata = expected.read_bytes()
    version = f"\nVersion: {VERSIONS['packaging']}\n".encode("ascii")
    if metadata.count(version) != 1:
        raise QualificationFailure("Could not prepare the distribution identity control.")
    expected.write_bytes(metadata.replace(version, b"\nVersion: 0.0.0\n"))
    try:
        run([*command, QPDF, "clean"], work, "Distribution version control failed.", expected=2)
    finally:
        expected.write_bytes(metadata)
    dependency = site / "lxml"
    dependency.rename(work / "lxml-missing")
    try:
        run([*command, QPDF, "clean"], work, "Missing dependency control failed.", expected=5)
    finally:
        (work / "lxml-missing").rename(dependency)


def qualify_pillow(python, work):
    site = work / "venv/lib/python3.14/site-packages"
    suffix = sysconfig.get_config_var("EXT_SUFFIX")
    imaging = site / "PIL" / f"_imaging{suffix}"
    imaging_ft = site / "PIL" / f"_imagingft{suffix}"

    def read_elf(option, extension):
        return run(
            [READELF, option, "--wide", extension], work,
            "Could not inspect the pinned Pillow ELF extension.",
            seconds=5, capture=True,
        )

    needed = rb"\(NEEDED\)[^\n]*\[([^\]]+)\]"
    font_libraries = re.findall(needed, read_elf("--dynamic", imaging_ft))
    if any(b"libraqm" in library or b"libfribidi" in library for library in font_libraries):
        raise QualificationFailure("Pillow directly links a separate Raqm or FriBiDi library.")
    # Check local as well as exported definitions in the repaired wheel.
    symbols = {
        fields[-1]
        for line in read_elf("--symbols", imaging_ft).splitlines()
        if len(fields := line.split()) >= 8
        and fields[3] == b"FUNC" and fields[6].isdigit()
    }
    if not {b"raqm_version_string", b"load_fribidi"} <= symbols:
        raise QualificationFailure("Pillow's compiled Raqm or FriBiDi loader symbol is missing.")
    if b"libz.so.1" not in re.findall(needed, read_elf("--dynamic", imaging)):
        raise QualificationFailure("Expected Pillow to link the system libz.so.1 ABI.")

    outcome = run(
        [python, "-IB", "-W", "error", PROBE, "--pillow-inventory"], work,
        "Pillow runtime native dependency check failed.", expected=(0, 7),
    )
    print("Verified Pillow wheel inventory, Raqm 0.11.0, FriBiDi loader and host zlib.")
    if outcome == 7:
        print("Pillow loaded the optional host FriBiDi library.")
    else:
        print("Pillow ran without the optional host FriBiDi library.")


def qualify(work, architecture):
    wheelhouse = work / "wheels"
    wheelhouse.mkdir()
    requirements = install_wheel_files(architecture, wheelhouse, work)
    environment = work / "venv"
    run([sys.executable, "-IB", "-m", "venv", environment], work,
        "Disposable virtual environment setup failed.", seconds=45)
    python = environment / "bin/python"
    pip = [
        python, "-IB", "-m", "pip", "--isolated", "--disable-pip-version-check",
        "--no-cache-dir", "--require-virtualenv",
    ]
    run([
        *pip, "install", "--no-index", "--find-links", wheelhouse, "--only-binary=:all:",
        "--no-deps", "--require-hashes", "--no-compile", "-r", requirements,
    ], work, "Binary-only installation failed.", seconds=45)
    run([*pip, "check"], work, "Locked runtime dependency check failed.")
    run([*pip, "uninstall", "--yes", "pip"], work, "Installer removal failed.")
    qualify_pillow(python, work)
    smoke(python, architecture, work)


def interrupted(_number, _frame):
    raise QualificationFailure("PDF inspector qualification was interrupted.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-parent", type=Path, default=Path("/tmp"))
    parser.add_argument("--expected-architecture", choices=ARCHITECTURES)
    options = parser.parse_args()
    try:
        architecture, libc = check_host(options.expected_architecture)
        parent = options.work_parent.resolve(strict=True)
        if parent.is_relative_to(DIRECTORY.parents[1]):
            raise QualificationFailure("Scratch space must be outside the repository.")
        os.umask(0o077)
        for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
            signal.signal(number, interrupted)
        with tempfile.TemporaryDirectory(prefix="opencharter-inspector-", dir=parent) as path:
            qualify(Path(path), architecture)
    except QualificationFailure as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, ValueError, BadZipFile):
        print("PDF inspector scratch or verified wheel could not be processed.", file=sys.stderr)
        return 1
    print(f"Qualified CPython 3.14.11, pikepdf 10.19.0 and qpdf {QPDF} on {architecture}, {libc}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
