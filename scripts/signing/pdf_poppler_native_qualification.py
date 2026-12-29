"""Qualify the signed T74 Poppler build on fixed PDFs in the T138 sandbox."""

import argparse
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_qualification import (
    MIB, QualificationFailure, check_host, interrupted, require_bounded_curl,
)
from pdf_qpdf_native_sandbox import DOCKER, bind_readonly, client_command, client_environment, disposable_sandbox
from pdf_renderer_inputs import DEBIAN, fetch


SOURCE = Path(__file__).resolve().parent
VERSION = "25.03.0-5+deb13u4"
TARGET = {"x86_64": "amd64", "aarch64": "arm64"}
CONTROLS = (
    ("draw", 0, b"Poppler live page plan and 1x1 initial allocation reuse passed."),
    ("clip", 0, b"Poppler live crop path, Splash matrix and resize allocation passed."),
    ("deny", 21, b"Poppler changed expectation denied with zero bitmap allocations."),
    ("initial-failure", 22, b"Poppler initial 1x1 RGB allocation failed and was denied."),
    ("resize-failure", 23, b"Poppler resize allocation failed and its 1x1 fallback was denied."),
    ("linkage-deny", 24, b"Poppler runtime linkage rejected."),
)
PROBE_FAILURES = frozenset((
    b"Poppler floating-point environment rejected.",
    b"Poppler bitmap allocation order disagreed.",
    b"Poppler bitmap constructor disagreed.",
    b"Poppler bitmap returned no RGB storage.",
    b"Poppler bitmap storage disagreed.",
    b"Poppler complete plan check disagreed.",
    b"Poppler crop path disagreed.",
    b"Poppler draw completion disagreed.",
    b"Poppler draw dispatch disagreed.",
    b"Poppler draw initialization disagreed.",
    b"Poppler draw operator was unexpected.",
    b"Poppler fallback observation disagreed.",
    b"Poppler initial antialias mask disagreed.",
    b"Poppler live Gfx state disagreed.",
    b"Poppler live Splash state disagreed.",
    b"Poppler plan dispatch disagreed.",
    b"Poppler planned crop decision disagreed.",
    b"Poppler planned with a bitmap.",
    b"Poppler planning interpreted a page operator.",
    b"Poppler reconstructed the xref.",
    b"Poppler rejected an unexpected plan.",
    b"Poppler reported a diagnostic.",
    b"Poppler runtime linkage rejected.",
    b"Poppler synthetic PDF rejected.",
    b"Poppler synthetic page rejected.",
    b"Poppler synthetic RGB marker disagreed.",
    b"Poppler synthetic slice bounds disagreed.",
))


def require(condition, message):
    if not condition:
        raise QualificationFailure(message)


def build(work, architecture):
    require_bounded_curl(work)
    context = work / "context"
    context.mkdir()
    revision, count, digest = DEBIAN[architecture]
    fetch(
        "https://raw.githubusercontent.com/debuerreotype/docker-debian-artifacts/"
        f"{revision}/trixie/slim/oci/blobs/rootfs.tar.gz",
        context / "base.tar.gz", count, digest,
    )
    renderer = (SOURCE / "pdf_renderer.Dockerfile").read_text(encoding="ascii")
    system, separator, _ = renderer.partition("\nFROM system AS inspector-build\n")
    runtime_pin = f"poppler-utils={VERSION} "
    require(
        separator and system.startswith("FROM scratch AS system\n") and system.count(runtime_pin) == 1,
        "Poppler renderer system pins changed.",
    )
    development = " ".join(
        f"{package}={VERSION}" for package in ("libpoppler147", "libpoppler-dev", "libpoppler-private-dev")
    )
    system = system.replace(runtime_pin, f"{runtime_pin}{development} g++ binutils ")
    (context / "Dockerfile").write_text(system + """
FROM system AS build
COPY pdf_poppler_native_probe.cc /probe.cc
COPY pdf_poppler_native_build.sh /build.sh
RUN --network=none /bin/bash /build.sh

FROM scratch
COPY --from=build /out/ /
""", encoding="ascii")
    for name in ("pdf_poppler_native_probe.cc", "pdf_poppler_native_build.sh"):
        shutil.copyfile(SOURCE / name, context / name)
    exported = work / "exported"
    # Buildx writes exported libraries in the client. Its file limit must fit a
    # library as well as the private build transcript.
    with tempfile.TemporaryFile(dir=work) as diagnostics:
        try:
            outcome = subprocess.run(
                client_command([DOCKER, "buildx", "build", "--progress=plain", "--network=default",
                                "--no-cache", "--output", f"type=local,dest={exported}", context], 128 * MIB),
                cwd=work, env=client_environment(work), stdin=subprocess.DEVNULL, stdout=diagnostics,
                stderr=subprocess.STDOUT, start_new_session=True, timeout=280, check=False,
            )
        except subprocess.SubprocessError as error:
            raise QualificationFailure("Pinned Poppler build client failed or timed out.") from error
        if outcome.returncode:
            diagnostics.seek(0)
            raw = diagnostics.read(2 * 1024 * 1024)
            phases = re.findall(
                rb"(?m)^#[0-9]+ [0-9.]+ Poppler build phase failed \((packages|elf|symbols|compile|loader|closure|inventory)\)\.$",
                raw,
            )
            if phases:
                phase = phases[-1].decode("ascii")
            elif re.search(rb"(?mi)(?:^#\d+ |^ERROR: ).*(file too large|size limit)", raw):
                phase = "export size"
            elif re.search(rb"(?mi)(?:^#\d+ |^ERROR: ).*(lchown|failed to chown)", raw):
                phase = "export ownership"
            elif re.search(rb"(?m)^#\d+ [0-9.]+ (?:E:|W:) .*snapshot\.debian\.org", raw):
                phase = "snapshot transport"
            else:
                phase = "snapshot or export"
            source = re.search(rb"(?m)^#[0-9]+ [0-9.]+ Poppler compiler rejected source line ([0-9]{1,3})\.$", raw)
            detail = f" Compiler source line {int(source[1])}." if source else ""
            raise QualificationFailure(f"Pinned Poppler build failed ({phase}).{detail}")
    require(set(p.name for p in exported.iterdir()) == {"runtime", "closure", "probe", "identity"},
            "Poppler build export was unexpected.")
    return exported


def identities(exported, architecture):
    with (exported / "identity").open("rb") as report:
        raw = report.read(2049)
    target = TARGET[architecture]
    loader = "ld-linux-x86-64.so.2" if architecture == "x86_64" else "ld-linux-aarch64.so.1"
    version = re.escape(VERSION.encode("ascii"))
    pattern = (
        rb"Debian Poppler " + version + rb" " + target.encode("ascii") + rb"; GNU C\+\+ [0-9.]+\.\n"
        rb"(?:[0-9a-f]{64}  (?:runtime/libpoppler\.so\.147|runtime/" + re.escape(loader.encode("ascii"))
        + rb"|/usr/bin/pdftoppm|/usr/bin/[a-z0-9_+.-]+)\n){4}"
        rb"[0-9a-f]{64}  -\n"
    )
    require(len(raw) <= 2048 and re.fullmatch(pattern, raw), "Poppler public build identity was invalid.")
    lines = raw.decode("ascii").splitlines()
    print(lines[0])
    for line in lines[1:-1]:
        digest, file = line.split()
        print(f"{Path(file).name} SHA-256 {digest}.")
    print(f"Native package and library inventory SHA-256 {lines[-1].split()[0]}.")


def exercise(work, exported):
    archive = work / "offline.tar"
    with tarfile.open(archive, "w") as image:
        for name in ("runtime", "closure", "probe"):
            image.add(exported / name, arcname=name)
    with disposable_sandbox(work, archive) as sandbox:
        for role, status, expected in CONTROLS:
            output = work / "probe.log"
            extra = []
            search = "/runtime"
            if role == "linkage-deny":
                extra = bind_readonly(exported / "runtime/libpoppler.so.147", "/alternate/libpoppler.so.147")
                search = "/alternate:/runtime"
            message = f"Poppler {role} control failed."
            observed = sandbox.execute(
                role, ["/probe", role], output, message, seconds=15, file_limit=4096,
                options=("--env", f"LD_LIBRARY_PATH={search}", *extra), include_stderr=True,
            )
            allowed = [expected]
            if role in ("initial-failure", "resize-failure"):
                allowed.append(b"Out of memory")
            with output.open("rb") as report:
                diagnostics = report.read(4097)
            if len(diagnostics) <= 4096:
                failures = PROBE_FAILURES.intersection(diagnostics.splitlines())
                if len(failures) == 1 and observed in (1, 24) and observed != status:
                    raise QualificationFailure(f"{message} {next(iter(failures)).decode('ascii')}")
            require(observed == status and len(diagnostics) <= 4096
                    and diagnostics.endswith(b"\n") and sorted(diagnostics.splitlines()) == sorted(allowed), message)
            print(expected.decode("ascii"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-parent", type=Path, required=True)
    parser.add_argument("--expected-architecture", choices=TARGET, required=True)
    args = parser.parse_args()
    try:
        architecture, _ = check_host(args.expected_architecture)
        parent = args.work_parent.resolve(strict=True)
        require(not parent.is_relative_to(SOURCE.parents[1]), "Scratch space must be outside the repository.")
        for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
            signal.signal(number, interrupted)
        os.umask(0o077)
        with tempfile.TemporaryDirectory(prefix="opencharter-poppler-", dir=parent) as directory:
            work = Path(directory)
            exported = build(work, architecture)
            identities(exported, architecture)
            exercise(work, exported)
    except QualificationFailure as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, ValueError, tarfile.TarError):
        print("Poppler qualification scratch could not be processed.", file=sys.stderr)
        return 1
    print(f"Qualified the pinned offline Poppler probe on native Linux {architecture}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
