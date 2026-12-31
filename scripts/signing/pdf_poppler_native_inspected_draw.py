# SPDX-License-Identifier: AGPL-3.0-or-later
"""Qualify an independent inspector before the synthetic checked Poppler draw."""

from contextlib import contextmanager
import hashlib
import os
from struct import Struct
import sys
import tempfile
import uuid

from pdf_poppler_native_facts import DESCRIPTOR, pinned_sources
from pdf_poppler_native_grant import (
    CONTEXT, SETTINGS, SLOTS, admitted_grant, denied_dispatch, new_context, now_ms, require,
)
from pdf_qpdf_native_qualification import (
    digest, stage_bundle, stage_headers, stage_pipe_image, stage_runtime, verified_release,
)
from pdf_qpdf_native_sandbox import disposable_sandbox


DESCRIPTORS = b"".join(
    DESCRIPTOR.pack(slot, size, bytes.fromhex(sha256), pages)
    for slot, (size, sha256, pages) in enumerate(SLOTS)
)
DRAW_INSPECTION = Struct(">32sQ")
FIXTURE_SLOT = Struct(">II32s")
FRAME_HEADER = Struct(">8sHHII")
FAILURE = "Poppler independent inspection failed."
CONTROLS = (
    "late-disagreement", "source-order", "source-digest", "wrong-job",
    "failed-inspection", "cancel", "late-cancel", "receipt-cancel", "deadline",
)


def check_frames(admitted, frames):
    sources = pinned_sources(admitted, SLOTS)
    pending = memoryview(frames)
    for source, (size, sha256, _) in zip(sources, SLOTS, strict=True):
        require(len(pending) >= FIXTURE_SLOT.size, FAILURE)
        length, source_size, digest = FIXTURE_SLOT.unpack_from(pending)
        pending = pending[FIXTURE_SLOT.size:]
        require(FRAME_HEADER.size + size < length <= len(pending)
                and source_size == size and digest == bytes.fromhex(sha256), FAILURE)
        magic, version, reserved, facts, source_size = FRAME_HEADER.unpack_from(pending)
        require((magic, version, reserved, source_size) == (b"OCPDFIN\0", 1, 0, size)
                and length == FRAME_HEADER.size + facts + size
                and pending[length - size:length] == source, FAILURE)
        pending = pending[length:]
    require(not pending, FAILURE)


class Inspection:
    INPUT_LIMIT = 64 * 1024

    def __init__(self, sandbox, profile, control):
        self.sandbox = sandbox
        self.profile = profile
        self.control = control
        self.observed = False

    def context(self, renderer_profile):
        # A fresh opaque job identifier commits to both measured profiles,
        # known ordered inputs, draw settings and the one shared deadline.
        # T228 admits at most ten seconds of remaining time.
        deadline = now_ms() + (8_000 if self.control == "deadline" else 10_000)
        job_id = hashlib.sha256(
            b"OpenCharter inspected draw v1\0" + os.urandom(32)
            + self.profile + renderer_profile + DESCRIPTORS + SETTINGS
            + deadline.to_bytes(8, "big"),
        ).digest()
        return new_context(renderer_profile, deadline, job_id), deadline

    def check(self, context, admitted, frames):
        check_frames(admitted, frames)
        _, job_id, deadline, _, _ = CONTEXT.unpack(context)
        version = f"python{sys.version_info.major}.{sys.version_info.minor}"
        # Only a private receipt can return through the attached channel.
        # Container status is confirmed independently by the sandbox.
        with tempfile.TemporaryFile(dir=self.sandbox.work) as output:
            status = self.sandbox.execute_piped(
                f"inspected-{self.control}-{uuid.uuid4().hex}",
                [f"/python/bin/{version}", "-IBS", "/handoff/pdf_qpdf_native_input.py",
                 "inspected-draw", self.control],
                DRAW_INSPECTION.pack(job_id, deadline * 1_000_000) + frames, FAILURE,
                options=("--env", "LD_LIBRARY_PATH=/runtime:/python/lib"),
                seconds=20, output=output,
            )
            output.seek(0)
            receipt = output.read(len(job_id) + 1)

        if self.control == "wrong-job":
            crossed = bytes([job_id[0] ^ 1]) + job_id[1:]
            require(status == 0 and receipt == crossed, FAILURE)
        elif self.control != "accept":
            expected = job_id if self.control == "receipt-cancel" else b""
            require(status == 2 and receipt == expected, f"{FAILURE} {self.control} control disagreed.")
        else:
            require(status == 0 and receipt == job_id,
                    f"{FAILURE} Verified supervisor exit status {status}.")
        self.observed = True
        return status == 0 and receipt == job_id and now_ms() < deadline


@contextmanager
def inspected_draw_runtime(work, architecture, node):
    work.mkdir()
    source, archive, appimage = verified_release(work, architecture)
    headers = stage_headers(source, work)
    libraries = stage_bundle(archive, appimage, work, architecture)
    runtime, executable = stage_runtime(work, architecture, libraries, headers, node)
    image = stage_pipe_image(work, runtime, executable, architecture)
    profile = bytes.fromhex(digest(image))
    print(f"Independent qpdf inspection image SHA-256 {profile.hex()}.")
    with disposable_sandbox(work, image) as sandbox:
        yield sandbox, profile


def qualify_inspection_denials(work, node, profile, inspector, frame):
    sandbox, inspector_profile = inspector
    for control in CONTROLS:
        inspection = Inspection(sandbox, inspector_profile, control)
        with admitted_grant(work, node, profile, inspection=inspection) as (_, attempt):
            require(not attempt.consume(frame, denied_dispatch) and inspection.observed, FAILURE)
            require(not attempt.consume(frame, denied_dispatch), FAILURE)
    print("Poppler issued no grant after late inspection disagreement, source order or digest mismatch, "
          "wrong job, inspector failure, cancellation before or during receipt publication, "
          "input cancellation or deadline.")
