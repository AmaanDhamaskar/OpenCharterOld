# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bind fixed offline Poppler observations to the independent T186 replay."""

import hashlib
from io import BytesIO
from pathlib import Path
import struct
import subprocess
import tarfile
import tempfile

from pdf_inspector_qualification import QualificationFailure, disable_network
from pdf_qpdf_native_sandbox import client_command


BRIDGE = Path(__file__).with_name("pdf_renderer_poppler_facts.mjs")
# Measure these synthetic PDFs independently of the fixture generator and Poppler.
SLOTS = (
    (623, "c16116d3b1db524958493de7faa1622472da41e433d12cc71160d92f1be33399", 2),
    (617, "f387ba33f00937b0d96cf49c7f9e936b5632ef44baf6e5a72304b27dbeb2c9c2", 2),
)
DESCRIPTOR = struct.Struct(">BI32sH")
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


def bridge(work, node, *arguments):
    with tempfile.TemporaryFile(dir=work) as output:
        try:
            child = subprocess.run(
                client_command([node, BRIDGE, *arguments], 4096), cwd=work,
                env={"PATH": "/usr/bin:/bin", "HOME": str(work), "LC_ALL": "C"},
                stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.DEVNULL,
                timeout=20, preexec_fn=disable_network, check=False,
            )
        except (OSError, subprocess.SubprocessError) as error:
            raise QualificationFailure("Synthetic Poppler facts replay bridge failed.") from error
        output.seek(0)
        data = output.read(4097)
        if child.returncode or len(data) > 4096:
            raise QualificationFailure("Synthetic Poppler facts replay bridge rejected the control.")
        return data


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


def stage_facts(archive, work, exported, architecture, node):
    profile = profile_digest(exported, architecture)
    job = bytearray(profile)
    with BytesIO(bridge(work, node, "fixtures")) as fixtures:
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
    return profile.hex()


def check_facts(sandbox, work, node, profile):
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
            if len(data) != FRAME_BYTES or bridge(work, node, "check", profile, output) != NODE_SUCCESS:
                raise QualificationFailure(message)
            print(NODE_SUCCESS.decode("ascii"), end="")
        else:
            if data != denial:
                raise QualificationFailure(message)
            print(denial.decode("ascii"), end="")
