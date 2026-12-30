# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bind fixed offline Poppler observations to the independent T186 replay."""

from contextlib import contextmanager
import hashlib
from io import BytesIO
import os
from pathlib import Path
import struct
import subprocess
import tarfile
import tempfile
import time

from pdf_inspector_qualification import QualificationFailure, disable_network
from pdf_qpdf_native_sandbox import client_command


BRIDGE = Path(__file__).with_name("pdf_renderer_poppler_facts.mjs")
# Measure these synthetic PDFs independently of the fixture generator and Poppler.
SLOTS = (
    (614, "ed86308e9aaa8de7e3294c77fb03797b2714358e25faa9f8198dcfdfb1b8c588", 2),
    (608, "16967c1f4d0324c844d65bc30ed733ba8390d4a69ab3f133141079156b95634a", 2),
)
DESCRIPTOR = struct.Struct(">BI32sH")
SOURCE_BYTES = sum(length for length, _, _ in SLOTS)
FRAME_BYTES = 43 + len(SLOTS) * DESCRIPTOR.size + sum(count * 221 for _, _, count in SLOTS)
NODE_SUCCESS = b"Poppler ordered facts passed independent draw replay.\n"
DENIALS = (
    ("facts-descriptor-deny", 25, b"Poppler facts descriptor denied with zero bitmap allocations.\n"),
    ("facts-cancel", 26, b"Poppler facts cancelled with zero bitmap allocations.\n"),
    ("facts-source-deny", 27, b"Poppler facts source denied with zero bitmap allocations.\n"),
)
PROBE_FAILURES = frozenset((
    b"Poppler facts job rejected.\n",
    b"Poppler facts planning disagreed.\n",
    b"Poppler facts attempted bitmap allocation.\n",
    b"Poppler planning interpreted a page operator.\n",
    b"Poppler reconstructed the xref.\n",
    b"Poppler reported a diagnostic.\n",
))


def fixture_command(node, argument, file_limit=4096):
    return client_command([node, BRIDGE, argument], file_limit)


def fixture_environment(work):
    return {"PATH": "/usr/bin:/bin", "HOME": str(work), "LC_ALL": "C"}


def pinned_sources(contents, slots=SLOTS):
    with BytesIO(contents) as fixtures:
        for length, expected, _ in slots:
            source = fixtures.read(length)
            if len(source) != length or hashlib.sha256(source).hexdigest() != expected:
                raise QualificationFailure("Pinned Poppler facts fixture disagreed.")
            yield source
        if fixtures.read(1):
            raise QualificationFailure("Pinned Poppler facts fixtures contained trailing input.")


def fixture_header(work, node, target, *, slots=SLOTS, argument="--fixtures"):
    expected_size = sum(length for length, _, _ in slots)
    with tempfile.TemporaryFile(dir=work) as output:
        try:
            subprocess.run(
                fixture_command(node, argument, max(4096, expected_size + 1)), cwd=work, env=fixture_environment(work),
                stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.DEVNULL,
                preexec_fn=disable_network, timeout=20, check=True,
            )
        except (OSError, subprocess.SubprocessError) as error:
            raise QualificationFailure("Synthetic Poppler facts fixture generation failed.") from error
        contents = os.pread(output.fileno(), expected_size + 1, 0)
    with target.open("w", encoding="ascii") as header:
        header.write("// Generated from independently measured synthetic fixtures.\n")
        for slot, source in enumerate(pinned_sources(contents, slots)):
            header.write(f"constexpr std::array<unsigned char, {len(source)}> fixture{slot}{{\n")
            for offset in range(0, len(source), 16):
                values = ", ".join(f"0x{byte:02x}" for byte in source[offset:offset + 16])
                header.write(f"    {values},\n")
            header.write("};\n")
        header.write("constexpr std::array fixtures{\n")
        for slot, (_, expected, _) in enumerate(slots):
            values = ", ".join(f"0x{byte:02x}" for byte in bytes.fromhex(expected))
            header.write(f"    Fixture{{fixture{slot}, Digest{{{values}}}}},\n")
        header.write("};\n")


@contextmanager
def admitted_job(work, node, profile):
    message = "Synthetic Poppler facts replay bridge rejected the control."
    with tempfile.TemporaryFile(dir=work) as output:
        try:
            with subprocess.Popen(
                fixture_command(node, profile.hex()), cwd=work, env=fixture_environment(work),
                stdin=subprocess.PIPE, stdout=output, stderr=subprocess.DEVNULL, preexec_fn=disable_network,
            ) as child:
                try:
                    deadline = time.monotonic() + 20
                    while True:
                        fixtures = os.pread(output.fileno(), SOURCE_BYTES + 1, 0)
                        if len(fixtures) == SOURCE_BYTES and child.poll() is None:
                            break
                        if len(fixtures) > SOURCE_BYTES or child.poll() is not None or time.monotonic() >= deadline:
                            raise QualificationFailure(message)
                        time.sleep(0.05)

                    def accept(frame):
                        child.communicate(frame, timeout=20)
                        marker = os.pread(output.fileno(), len(NODE_SUCCESS) + 1, SOURCE_BYTES)
                        if child.returncode != 0 or marker != NODE_SUCCESS:
                            raise QualificationFailure(message)

                    yield fixtures, accept
                finally:
                    if child.poll() is None:
                        child.kill()
        except (OSError, subprocess.SubprocessError) as error:
            raise QualificationFailure("Synthetic Poppler facts replay bridge failed.") from error


def archive_file(archive, name, contents, mode=0o444):
    file = tarfile.TarInfo(name)
    file.mode = mode
    file.size = len(contents)
    archive.addfile(file, BytesIO(contents))


def stage_facts(archive, profile, admitted, slots=SLOTS):
    job = bytearray(profile)
    for slot, (source, (_, expected, pages)) in enumerate(zip(pinned_sources(admitted, slots), slots, strict=True)):
        archive_file(archive, f"facts-source-{slot}", source)
        job.extend(DESCRIPTOR.pack(slot, len(source), bytes.fromhex(expected), pages))
        if slot == 1:
            changed = bytearray(source)
            changed[-1] ^= 1
            archive_file(archive, "facts-changed-source", changed)
    archive_file(archive, "facts-job", job)
    # Change the second digest, after the original first document has been planned.
    job[len(profile) + DESCRIPTOR.size + 5] ^= 1
    archive_file(archive, "facts-changed-job", job)


def check_facts(sandbox, work, accept):
    output = work / "facts-output"

    def run(role, expected_status):
        message = f"Poppler {role} control failed."
        status = sandbox.execute(
            role, ["/probe", role], output, message, seconds=15, file_limit=4096,
            options=("--env", "LD_LIBRARY_PATH=/runtime"), include_stderr=True,
        )
        with output.open("rb") as report:
            data = report.read(4097)
        if status != expected_status:
            if data in PROBE_FAILURES:
                message += " " + data.decode("ascii").strip()
            raise QualificationFailure(message)
        return data

    frame = run("facts", 0)
    if len(frame) != FRAME_BYTES:
        raise QualificationFailure("Poppler facts frame length disagreed.")
    for role, status, denial in DENIALS:
        if run(role, status) != denial:
            raise QualificationFailure(f"Poppler {role} control failed.")
        print(denial.decode("ascii"), end="")
    for role, expected in (
        ("facts-publish-cancel", frame[:FRAME_BYTES // 2]),
        ("facts-written-cancel", frame),
    ):
        if run(role, 26) != expected:
            raise QualificationFailure(f"Poppler {role} control failed.")
    print("Poppler cancelled during frame publication and denied partial and complete output.")
    # A complete frame from a nonzero exit is never sent to the bridge.
    accept(frame)
    print(NODE_SUCCESS.decode("ascii"), end="")
