"""Qualify the signed T74 Poppler build on fixed PDFs in the T138 sandbox."""

import argparse
from contextlib import ExitStack
import hashlib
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
from pdf_poppler_native_draw import qualify_checked_draw
from pdf_poppler_native_facts import admitted_job, archive_file, check_facts, fixture_header, stage_facts
from pdf_poppler_native_grant import (
    SLOTS as GRANT_SLOTS, admitted_grant, qualify_bridge_denials, qualify_draw_job,
)
from pdf_poppler_native_inspected_draw import (
    Inspection, inspected_draw_runtime, qualify_inspection_denials,
)
from pdf_poppler_native_runtime import (
    check_profile_mismatch, check_runtime_mismatch, profile_digest, read_regular,
    runtime_manifest, stage_runtime, verified_profile,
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
ALLOCATION_FAILURE = b"Poppler bitmap allocation rejected."
ALLOCATION_FAULT = b"Poppler synthetic bitmap fault observed."
ALLOCATION_CONTROLS = (
    ("initial-object-failure", False),
    ("initial-metadata-failure", False),
    ("initial-rgb-failure", True),
    ("initial-alpha-failure", True),
    ("mask-object-failure", False),
    ("mask-metadata-failure", False),
    ("mask-storage-failure", True),
    ("resize-object-failure", False),
    ("resize-metadata-failure", False),
    ("resize-rgb-failure", True),
    ("resize-alpha-failure", True),
    ("wrong-stride", False),
    ("wrong-padding", False),
    ("wrong-width", False),
    ("wrong-height", False),
    ("wrong-mode", False),
    ("outside-bounds", False),
    ("nonfinite-bounds", False),
    ("zero-bounds", False),
)
PROBE_FAILURES = frozenset((
    b"Poppler floating-point environment rejected.",
    b"Poppler bitmap allocation order disagreed.",
    b"Poppler bitmap clear count disagreed.",
    b"Poppler reached bitmap clear after a synthetic fault.",
    b"Poppler bitmap constructor disagreed.",
    b"Poppler bitmap returned no RGB storage.",
    b"Poppler bitmap storage disagreed.",
    b"Poppler continued after a bitmap fault.",
    b"Poppler synthetic bitmap fault disagreed.",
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


def build(work, architecture, node, *, from_source, allocation, draw_grant=False, checked_draw=False):
    require_bounded_curl(work)
    context = work / "context"
    context.mkdir()
    header = context / "pdf_poppler_native_fixture_bytes.hh"
    if draw_grant:
        fixture_header(work, node, header, slots=GRANT_SLOTS, argument="--grant-fixtures")
    else:
        fixture_header(work, node, header)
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
    if from_source:
        system = source_system(system)
        stages = """
FROM system AS build
COPY --chmod=0444 pdf_poppler_native_probe.cc pdf_poppler_native_facts.hh pdf_poppler_native_build.sh /qualification/
COPY --chmod=0444 pdf_poppler_native_fixture_bytes.hh /qualification/
COPY --chmod=0444 pdf_poppler_native_source.sh pdf_poppler_native_flags.py /qualification/
RUN --network=none install -d -o 65532 -g 65532 /out
USER 65532:65532
RUN --network=none --mount=type=tmpfs,target=/tmp,size=1073741824 \\
    /usr/bin/prlimit --as=1610612736 --fsize=134217728 --nofile=256 --nproc=128 --core=0 -- \\
    /usr/bin/timeout --kill-after=10s 18m /usr/bin/env -i PATH=/usr/bin:/bin LC_ALL=C TZ=UTC \\
    HOME=/nonexistent TMPDIR=/tmp /bin/bash /qualification/pdf_poppler_native_source.sh

FROM scratch
COPY --from=build --chown=0:0 /out/ /
"""
        for name in ("pdf_poppler_native_source.sh", "pdf_poppler_native_flags.py"):
            shutil.copyfile(SOURCE / name, context / name)
        if allocation:
            stages = stages.replace(
                "RUN --network=none install",
                "COPY --chmod=0444 pdf_poppler_native_allocation.py pdf_poppler_native_allocation.hh /qualification/\n"
                "RUN --network=none install",
            ).replace("pdf_poppler_native_source.sh\n\nFROM scratch", "pdf_poppler_native_source.sh allocation\n\nFROM scratch")
            shutil.copyfile(SOURCE / "pdf_poppler_native_allocation.py", context / "pdf_poppler_native_allocation.py")
            addition = "pdf_poppler_native_allocation.hh"
            shutil.copyfile(SOURCE.parents[1] / "apps/worker/src/signing" / addition, context / addition)
        if checked_draw:
            draw_script = "pdf_poppler_native_draw_source.py"
            native_headers = ("pdf_poppler_native_draw.hh", "pdf_poppler_native_draw_allocation.hh")
            stages = stages.replace(
                "RUN --network=none install",
                f"COPY --chmod=0444 {draw_script} {' '.join(native_headers)} /qualification/\n"
                "RUN --network=none install",
            ).replace("pdf_poppler_native_source.sh allocation", "pdf_poppler_native_source.sh checked-draw")
            shutil.copyfile(SOURCE / draw_script, context / draw_script)
            for name in native_headers:
                shutil.copyfile(SOURCE.parents[1] / "apps/worker/src/signing" / name, context / name)
    else:
        stages = """
FROM system AS build
COPY pdf_poppler_native_probe.cc /probe.cc
COPY --chmod=0444 pdf_poppler_native_facts.hh pdf_poppler_native_fixture_bytes.hh /
COPY pdf_poppler_native_build.sh /build.sh
RUN --network=none /bin/bash /build.sh

FROM scratch
COPY --from=build /out/ /
"""
    probe = SOURCE / "pdf_poppler_native_probe.cc"
    if draw_grant:
        header_name = "pdf_poppler_native_grant.hh"
        header_path = "/" + ("qualification/" if from_source else "")
        stages = stages.replace("FROM system AS build\n", f"FROM system AS build\nCOPY --chmod=0444 {header_name} {header_path}\n")
        shutil.copyfile(SOURCE.parents[1] / "apps/worker/src/signing" / header_name, context / header_name)
        (context / probe.name).write_text(
            "#define POPPLER_DRAW_GRANT_CONTROL\n" + probe.read_text(encoding="ascii"),
            encoding="ascii",
        )
    else:
        shutil.copyfile(probe, context / probe.name)
    (context / "Dockerfile").write_text(system + stages, encoding="ascii")
    shutil.copyfile(SOURCE / "pdf_poppler_native_build.sh", context / "pdf_poppler_native_build.sh")
    shutil.copyfile(SOURCE.parents[1] / "apps/worker/src/signing/pdf_poppler_native_facts.hh",
                    context / "pdf_poppler_native_facts.hh")
    exported = work / "exported"
    # Buildx writes exported libraries in the client. Its file limit must fit a
    # library as well as the private build transcript.
    with tempfile.TemporaryFile(dir=work) as diagnostics:
        try:
            outcome = subprocess.run(
                client_command([DOCKER, "buildx", "build", "--progress=plain", "--network=default",
                                "--no-cache", "--output", f"type=local,dest={exported}", context], 128 * MIB),
                cwd=work, env=client_environment(work), stdin=subprocess.DEVNULL, stdout=diagnostics,
                stderr=subprocess.STDOUT, start_new_session=True, timeout=1350 if from_source else 280, check=False,
            )
        except subprocess.SubprocessError as error:
            raise QualificationFailure("Pinned Poppler build client failed or timed out.") from error
        if outcome.returncode:
            diagnostics.seek(0)
            raw = diagnostics.read(2 * 1024 * 1024)
            phases = re.findall(
                rb"(?m)^#[0-9]+ [0-9.]+ Poppler (?:source )?build phase failed "
                rb"\((packages|elf|symbols|compile|loader|closure|dependencies|inventory|source verification|"
                rb"extraction|allocation source|configuration|flags|repeatability|probe headers|core compilation|"
                rb"compiler input missing|compiler flags rejected|binary64 compiler guard|"
                rb"compiler resource limit|native linker rejected|missing build prerequisite|"
                rb"compiler process rejected|missing CLI build target|compiler rejected source)\)\.$",
                raw,
            )
            if phases:
                phase = phases[0].decode("ascii")
            elif re.search(rb"(?mi)(?:^#\d+ |^ERROR: ).*(file too large|size limit)", raw):
                phase = "export size"
            elif re.search(rb"(?mi)(?:^#\d+ |^ERROR: ).*(dockerfile parse error|unexpected key|unknown flag)", raw):
                phase = "build recipe syntax"
            elif re.search(rb"(?mi)(?:^#\d+ |^ERROR: ).*(lchown|failed to chown)", raw):
                phase = "export ownership"
            elif re.search(rb"(?m)^#\d+ [0-9.]+ (?:E:|W:) .*snapshot\.debian\.org", raw):
                phase = "snapshot transport"
            else:
                phase = "snapshot or export"
            probe_locations = re.findall(
                rb"(?m)^#[0-9]+ [0-9.]+ Poppler probe compiler rejected (probe|facts|draw|grant) line ([0-9]{1,4})\.$",
                raw,
            )
            native = re.search(
                rb"(?m)^#[0-9]+ [0-9.]+ Poppler compiler rejected public source "
                rb"([A-Za-z_0-9]{1,40}\.(?:c|cc|h)) line ([0-9]{1,5})\.$", raw,
            )
            detail = "".join(
                f" Probe {file.decode('ascii')} line {int(line)}." for file, line in probe_locations[:4]
            )
            if native:
                detail = f" Public source {native[1].decode('ascii')} line {int(native[2])}."
            prerequisite = re.search(
                rb"(?m)^#[0-9]+ [0-9.]+ Poppler build prerequisite missing: ([A-Za-z0-9_.+-]{1,59})\.$", raw,
            )
            if prerequisite:
                detail += f" Missing build prerequisite {prerequisite[1].decode('ascii')}."
            started = re.search(rb"(?m)^#[0-9]+ [0-9.]+ Poppler source build commands started: ([0-9]{1,4})\.$", raw)
            if started:
                detail += f" Build commands started {int(started[1])}."
            audit = re.search(
                rb"(?m)^#[0-9]+ [0-9.]+ Poppler compiler evidence rejected "
                rb"\((compiler|native target|required floating-point flags|code generation flags|"
                rb"optimization level|delegated flags|floating-point guard|compile command|"
                rb"compiler input or output path|compiler output|Splash sources|duplicate commands|"
                rb"required commands|malformed transcript)\)\.$", raw,
            )
            if audit:
                detail += f" Compiler evidence rejected ({audit[1].decode('ascii')})."
            raise QualificationFailure(f"Pinned Poppler build failed ({phase}).{detail}")
    expected = {"runtime", "runtime-digests", "closure", "probe", "identity"}
    if from_source:
        expected.add("source-identity")
    if allocation:
        expected.add("allocation-identity")
    if checked_draw:
        expected.add("draw-identity")
    require(set(p.name for p in exported.iterdir()) == expected, "Poppler build export was unexpected.")
    return exported


def source_system(system):
    # APT authenticates source indices and archives against the same Release
    # as the binary packages. The offline stage also checks the T114 byte pins.
    update = "    apt-get -o Acquire::Retries=2"
    cleanup = "    rm -rf /var/lib/apt/lists/*;"
    runtime_pin = f"poppler-utils={VERSION} "
    require(system.count(update) == 1 and system.count(cleanup) == 1
            and system.count(runtime_pin) == 1, "Poppler source snapshot recipe changed.")
    system = system.replace(update, """    sed -n 's/^deb \\(.*archive\\/debian\\/.* trixie main\\)$/deb-src \\1/p' \\
      /etc/apt/sources.list > /etc/apt/sources.list.d/poppler-source.list; \\
""" + update)
    packages = (
        "cmake ninja-build pkgconf python3 dpkg-dev patch "
        "libboost-dev libfontconfig-dev libfreetype-dev zlib1g-dev libjpeg62-turbo-dev "
        "libcurl4-gnutls-dev libgpgmepp-dev libgpgme-dev libnss3-dev libopenjp2-7-dev "
        "liblcms2-dev libpng-dev libtiff-dev"
    )
    system = system.replace(runtime_pin, f"{runtime_pin}{packages} ")
    return system.replace(cleanup, f"""    mkdir -p /archives; \\
    cd /archives; \\
    apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=15 \\
      --download-only --only-source source poppler={VERSION}; \\
{cleanup}""")


def source_identity(raw, exported, architecture):
    pin = re.escape(f"Poppler source {VERSION} {TARGET[architecture]}; GNU C++ 14.2.0.".encode("ascii"))
    fields = (
        b"source-library", b"source-pdftoppm", b"fp-commands", b"fp-objects",
        b"build-and-runtime-inputs",
    )
    loader = b"ld-linux-x86-64.so.2" if architecture == "x86_64" else b"ld-linux-aarch64.so.1"
    edge = rb" (?:equal|source-direct|packaged-direct)\n"
    pattern = (
        pin + rb"\nGNU build ID [0-9a-f]{40}\.\n"
        + re.escape(loader) + edge + rb"libgcc_s\.so\.1" + edge
        + b"".join(rb"[0-9a-f]{64}  " + field + rb"\n" for field in fields)
    )
    require(re.fullmatch(pattern, raw), "Poppler source build identity was invalid.")
    library = exported / "runtime/libpoppler.so.147"
    require(library.is_file() and not library.is_symlink() and 0 < library.stat().st_size < 128 * MIB,
            "Poppler source library export was invalid.")
    with library.open("rb") as stream:
        require(hashlib.file_digest(stream, "sha256").hexdigest().encode("ascii") == raw.splitlines()[4][:64],
                "Poppler source library export digest disagreed.")
    print(raw.decode("ascii"), end="")
    print("Poppler signed source, Debian patches and strict binary64 compilation passed.")
    print("Poppler clean rebuild produced identical core library and pdftoppm bytes.")


def identities(records, exported, architecture, *, from_source):
    raw = records["identity"]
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
    if from_source:
        source_identity(records["source-identity"], exported, architecture)
    lines = raw.decode("ascii").splitlines()
    if not from_source:
        print(lines[0])
    for line in lines[1:-1]:
        digest, file = line.split()
        print(f"{Path(file).name} SHA-256 {digest}.")
    print(f"Native package and library inventory SHA-256 {lines[-1].split()[0]}.")


def exercise(work, exported, architecture, node, *, from_source, allocation, draw_grant=False, checked_draw=False):
    limits = {"probe": 128 * MIB, "identity": 2048, "closure": 16384, "runtime-digests": 16384}
    if from_source:
        limits["source-identity"] = 2048
    if allocation:
        limits["allocation-identity"] = 1024
    if checked_draw:
        limits["draw-identity"] = 1024
    records = {
        name: read_regular(exported / name, limit, "Poppler build record was invalid.")
        for name, limit in limits.items()
    }
    inventory = hashlib.sha256(records["runtime-digests"]).hexdigest()
    if checked_draw:
        measured = profile_digest(records, architecture, allocation, draw_grant, checked_draw).hex()
        print(f"Poppler checked draw runtime manifest SHA-256 {inventory}.")
        print(f"Poppler checked draw complete profile SHA-256 {measured}.")
    elif draw_grant:
        measured = profile_digest(records, architecture, allocation, draw_grant).hex()
        print(f"Poppler draw grant complete profile SHA-256 {measured}.")
    elif allocation:
        # This reports only public digests. Measurement never stages or admits
        # documents until the independent pins match in both verifiers below.
        print(f"Poppler allocation runtime manifest SHA-256 {inventory}.")
        print(f"Poppler allocation complete profile SHA-256 {profile_digest(records, architecture, allocation).hex()}.")
    loader, files = runtime_manifest(records, architecture, from_source, allocation, checked_draw)
    profile = verified_profile(records, architecture, from_source, allocation, draw_grant, checked_draw)
    identities(records, exported, architecture, from_source=from_source)
    if allocation:
        print("Poppler verified the reviewed allocation source changes and complete profile.")
    check_profile_mismatch(records, architecture, from_source, allocation, draw_grant, checked_draw)
    print(f"Native runtime manifest SHA-256 {inventory}.")
    check_runtime_mismatch(work, exported / "runtime", loader, files)
    with ExitStack() as stack:
        inspector = None
        if checked_draw:
            inspector = stack.enter_context(inspected_draw_runtime(work / "inspector", architecture, node))

        def open_attempt():
            inspection = None if inspector is None else Inspection(*inspector, "accept")
            return admitted_grant(work, node, profile, inspection=inspection)

        archive = work / "offline.tar"
        with tarfile.open(archive, "w") as image:
            stage_runtime(image, exported / "runtime", loader, files)
            archive_file(image, "probe", records["probe"], 0o555)
            archive_file(image, "closure", records["closure"])
            if draw_grant:
                fixtures, job = stack.enter_context(open_attempt())
                stage_facts(image, profile, fixtures, GRANT_SLOTS)
            else:
                fixtures, accept = stack.enter_context(admitted_job(work, node, profile))
                stage_facts(image, profile, fixtures)
        sandbox = stack.enter_context(disposable_sandbox(work, archive))
        if checked_draw:
            frame = qualify_checked_draw(work, sandbox, job, open_attempt)
            qualify_inspection_denials(work, node, profile, inspector, frame)
            return
        if draw_grant:
            frame = qualify_draw_job(sandbox, work, job)
            qualify_bridge_denials(work, node, profile, frame)
            return
        check_facts(sandbox, work, accept)
        controls = [(role, status, [expected]) for role, status, expected in CONTROLS
                    if not allocation or status not in (22, 23)]
        if allocation:
            for role, oom in ALLOCATION_CONTROLS:
                allowed = [ALLOCATION_FAILURE, ALLOCATION_FAULT]
                if oom:
                    allowed.append(b"Out of memory")
                controls.append((role, 28, allowed))
        else:
            for _, status, allowed in controls:
                if status in (22, 23):
                    allowed.append(b"Out of memory")
        for role, status, allowed in controls:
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
            with output.open("rb") as report:
                diagnostics = report.read(4097)
            if len(diagnostics) <= 4096:
                failures = PROBE_FAILURES.intersection(diagnostics.splitlines())
                if len(failures) == 1 and observed in (1, 24) and observed != status:
                    raise QualificationFailure(f"{message} {next(iter(failures)).decode('ascii')}")
            require(observed == status and len(diagnostics) <= 4096
                    and diagnostics.endswith(b"\n") and sorted(diagnostics.splitlines()) == sorted(allowed), message)
            if status == 28:
                print(f"Poppler allocation control {role} denied before bitmap clear, draw or release.")
            else:
                print(allowed[0].decode("ascii"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    profile = parser.add_mutually_exclusive_group()
    profile.add_argument("--from-source", action="store_true", help="Qualify the signed T114 source build.")
    profile.add_argument("--allocation-profile", action="store_true", help="Qualify the private T210 allocation build.")
    parser.add_argument("--draw-grant", action="store_true", help="Qualify a single private acceptance-only handoff.")
    parser.add_argument("--checked-draw", action="store_true", help="Qualify independent inspection and the checked T211 draw.")
    parser.add_argument("--work-parent", type=Path, required=True)
    parser.add_argument("--expected-architecture", choices=TARGET, required=True)
    args = parser.parse_args()
    if args.checked_draw and (args.from_source or args.allocation_profile or args.draw_grant):
        parser.error("--checked-draw selects its own checked allocation and grant profile")
    if args.from_source and args.draw_grant:
        parser.error("--draw-grant is supported by the packaged and checked allocation builds")
    try:
        architecture, _ = check_host(args.expected_architecture)
        node = Path(os.environ.get("PDF_POPPLER_FIXTURE_NODE", ""))
        require(node.is_absolute() and node.is_file(), "Pinned Node binary is required for Poppler facts fixtures.")
        parent = args.work_parent.resolve(strict=True)
        require(not parent.is_relative_to(SOURCE.parents[1]), "Scratch space must be outside the repository.")
        for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
            signal.signal(number, interrupted)
        os.umask(0o077)
        with tempfile.TemporaryDirectory(prefix="opencharter-poppler-", dir=parent) as directory:
            work = Path(directory)
            allocation = args.allocation_profile or args.checked_draw
            options = dict(
                from_source=args.from_source or allocation, allocation=allocation,
                draw_grant=args.draw_grant or args.checked_draw, checked_draw=args.checked_draw,
            )
            exported = build(work, architecture, node, **options)
            exercise(work, exported, architecture, node, **options)
    except QualificationFailure as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, ValueError, tarfile.TarError):
        print("Poppler qualification scratch could not be processed.", file=sys.stderr)
        return 1
    lane = "allocation " if args.allocation_profile else ("source " if args.from_source else "")
    qualification = "checked draw " if args.checked_draw else ("draw-grant " if args.draw_grant else "")
    print(f"Qualified the pinned offline Poppler {lane}{qualification}probe on native Linux {architecture}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
