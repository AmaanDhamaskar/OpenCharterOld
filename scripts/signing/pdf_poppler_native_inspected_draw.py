# SPDX-License-Identifier: AGPL-3.0-or-later
"""Qualify an independent inspector before the synthetic checked Poppler draw."""

from contextlib import contextmanager
import hashlib
import os
import signal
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
from pdf_qpdf_native_sandbox import SIGNALS, disposable_sandbox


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
    "failed-inspection", "cancel", "late-cancel", "receipt-cancel", "terminal-cancel", "deadline",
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

    def check(self, job, admitted, frames):
        check_frames(admitted, frames)
        _, job_id, deadline, _, _ = CONTEXT.unpack(job.context)
        expected = job_id.hex().encode("ascii")
        version = f"python{sys.version_info.major}.{sys.version_info.minor}"
        # The attached channel carries only the private receipt and signal
        # bytes. The sandbox independently confirms container status.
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
            record = output.read(len(expected) + 2)

        # A delivered signal latches cancellation on the same one-use job
        # even when the supervisor writes a full receipt and exits zero.
        cancelled = any(number in SIGNALS for number in record)
        if cancelled:
            job.cancel()
        receipt = bytes(number for number in record if number not in SIGNALS)

        if self.control == "accept":
            require(cancelled or (status == 0 and record == expected),
                    f"{FAILURE} Verified supervisor exit status {status}.")
        else:
            control_status, control_record = 2, b""
            if self.control == "wrong-job":
                crossed = bytes([job_id[0] ^ 1]) + job_id[1:]
                control_status, control_record = 0, crossed.hex().encode("ascii")
            elif self.control in ("receipt-cancel", "terminal-cancel"):
                control_status = 0 if self.control == "terminal-cancel" else 2
                control_record = expected + bytes([signal.SIGTERM])
            require(status == control_status and record == control_record,
                    f"{FAILURE} {self.control} control disagreed.")
        self.observed = True
        return status == 0 and receipt == expected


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
    print("Poppler denied a zero-exit inspection after cancellation beyond the final supervisor check.")
