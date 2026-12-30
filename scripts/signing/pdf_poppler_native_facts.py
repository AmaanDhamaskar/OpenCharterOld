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
)
PROBE_FAILURES = frozenset((
    b"Poppler facts job rejected.\n",
    b"Poppler facts source rejected.\n",
    b"Poppler facts planning disagreed.\n",
    b"Poppler facts attempted bitmap allocation.\n",
    b"Poppler planning interpreted a page operator.\n",
    b"Poppler reconstructed the xref.\n",
    b"Poppler reported a diagnostic.\n",
))


@contextmanager
def admitted_job(work, node, profile):
    message = "Synthetic Poppler facts replay bridge rejected the control."
    with tempfile.TemporaryFile(dir=work) as output:
        try:
            with subprocess.Popen(
                client_command([node, BRIDGE, profile.hex()], 4096), cwd=work,
                env={"PATH": "/usr/bin:/bin", "HOME": str(work), "LC_ALL": "C"},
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


def profile_digest(exported, architecture):
    digest = hashlib.sha256(b"opencharter-poppler-facts-v1\0dpi=144;crop;top-down\0")
    digest.update(architecture.encode("ascii") + b"\0")
    names = ["probe", "identity", "closure"]
    if (exported / "source-identity").is_file():
        names.append("source-identity")
    for name in names:
        with (exported / name).open("rb") as record:
            digest.update(name.encode("ascii") + b"\0" + hashlib.file_digest(record, "sha256").digest())
    return digest.digest()


def archive_file(archive, name, contents):
    file = tarfile.TarInfo(name)
    file.mode = 0o444
    file.size = len(contents)
    archive.addfile(file, BytesIO(contents))


def stage_facts(archive, profile, admitted):
    job = bytearray(profile)
    with BytesIO(admitted) as fixtures:
        for slot, (length, expected, pages) in enumerate(SLOTS):
            source = fixtures.read(length)
            if len(source) != length or hashlib.sha256(source).hexdigest() != expected:
                raise QualificationFailure("Pinned Poppler facts fixture disagreed.")
            archive_file(archive, f"facts-source-{slot}", source)
            job.extend(DESCRIPTOR.pack(slot, length, bytes.fromhex(expected), pages))
        if fixtures.read(1):
            raise QualificationFailure("Pinned Poppler facts fixtures contained trailing input.")
    archive_file(archive, "facts-job", job)
    # Change the second digest, after the original first document has been planned.
    job[len(profile) + DESCRIPTOR.size + 5] ^= 1
    archive_file(archive, "facts-changed-job", job)

def check_facts(sandbox, work, accept):
    output = work / "facts-output"
    controls = (("facts", 0, None), *DENIALS)
    for role, expected_status, denial in controls:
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
        if denial is None:
            if len(data) != FRAME_BYTES:
                raise QualificationFailure(message)
            accept(data)
            print(NODE_SUCCESS.decode("ascii"), end="")
        else:
            if data != denial:
                raise QualificationFailure(message)
            print(denial.decode("ascii"), end="")
