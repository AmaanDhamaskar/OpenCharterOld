# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run the one-use T186 handoff in the synthetic qualification coordinator."""

from contextlib import contextmanager
import os
import struct
import subprocess
import tempfile
import time

from pdf_inspector_qualification import QualificationFailure, disable_network
from pdf_poppler_native_facts import (
    BRIDGE, DESCRIPTOR, archive_file, fixture_environment, pinned_sources, stage_facts,
)
from pdf_qpdf_native_sandbox import bind_readonly, client_command


# Independently computed from the public synthetic PDFs, in approved order.
SLOTS = (
    (2394, "5cfecc482b46b6e0a570824069a2fb1bdcbd7be7076a542a936f3be1ad1fc470", 3),
    (2102, "f7eb7c48e43d48cc8571a06416748a97a64f5fce778775af9803084d5f6a6959", 2),
)
SOURCE_BYTES = sum(length for length, _, _ in SLOTS)
FRAME_BYTES = 43 + len(SLOTS) * DESCRIPTOR.size + sum(count * 221 for _, _, count in SLOTS)
NATIVE_OUTPUT_LIMIT = 4096
BRIDGE_OUTPUT_LIMIT = 8192
SETTINGS = b"144;crop;top-down;rgb8;white;no-aa;no-annot"
CONTEXT = struct.Struct(">8s32sQ32s" + str(len(SETTINGS)) + "s")
BRIDGE_FAILURE = "Poppler draw-grant bridge failed."
CALLER_FAILURE = "Poppler draw-grant probe failed."
ACCEPTED = b"Poppler approved the complete replanned set with zero bitmap allocations.\n"
DENIED = b"Poppler draw grant denied with zero bitmap allocations.\n"
JOB_DENIED = b"Poppler facts job rejected.\n"
FIXED_CALLER_FAILURES = frozenset((
    JOB_DENIED,
    b"Poppler facts planning disagreed.\n",
    b"Poppler facts attempted bitmap allocation.\n",
    b"Poppler facts cancelled with zero bitmap allocations.\n",
    b"Poppler planning interpreted a page operator.\n",
    b"Poppler reconstructed the xref.\n",
    b"Poppler reported a diagnostic.\n",
    b"Poppler runtime linkage rejected.\n",
))


def require(condition, message):
    if not condition:
        raise QualificationFailure(message)


def now_ms():
    return time.monotonic_ns() // 1_000_000


def new_context(profile, deadline):
    return CONTEXT.pack(b"OCPDRAW\x01", os.urandom(32), deadline, profile, SETTINGS)


class DrawJob:
    """The live coordinator owns the only callable capability for this attempt."""

    def __init__(self, context, deadline, approve):
        self.context = context
        self.deadline = deadline
        self._approve = approve

    def close(self):
        self._approve = None

    def consume(self, frame, dispatch):
        approve = self._approve
        # Taking the private capability is terminal even if approval, validation,
        # dispatch, or teardown fails. A previous result cannot issue a new grant.
        self.close()
        if approve is None or now_ms() >= self.deadline:
            return False
        grant = approve(frame)
        if grant is None or now_ms() >= self.deadline:
            return False
        require(grant == self.context + frame and len(frame) == FRAME_BYTES, BRIDGE_FAILURE)
        dispatch(grant)
        return True


@contextmanager
def admitted_grant(work, node, profile, control="accept", *, stale=False):
    deadline = 0 if stale else now_ms() + 120_000
    context = new_context(profile, deadline)
    command = client_command([node, BRIDGE, "--grant", context.hex(), control], BRIDGE_OUTPUT_LIMIT)
    with tempfile.TemporaryFile(dir=work) as output:
        try:
            with subprocess.Popen(
                command, cwd=work, env=fixture_environment(work), stdin=subprocess.PIPE,
                stdout=output, stderr=subprocess.DEVNULL, preexec_fn=disable_network,
            ) as child:
                try:
                    start_deadline = time.monotonic() + 20
                    while True:
                        admitted = os.pread(output.fileno(), SOURCE_BYTES + 1, 0)
                        require(child.poll() is None and time.monotonic() < start_deadline, BRIDGE_FAILURE)
                        if len(admitted) == SOURCE_BYTES:
                            break
                        require(len(admitted) < SOURCE_BYTES, BRIDGE_FAILURE)
                        time.sleep(0.05)
                    # Independent input pins apply to the bytes returned by T61,
                    # as well as those compiled into the native plan executable.
                    tuple(pinned_sources(admitted, SLOTS))

                    def approve(frame):
                        require(len(frame) <= FRAME_BYTES + 1, BRIDGE_FAILURE)
                        child.communicate(frame, timeout=20)
                        record = os.pread(output.fileno(), CONTEXT.size + FRAME_BYTES + 1, SOURCE_BYTES)
                        if child.returncode == 2 and not record:
                            return None
                        require(child.returncode == 0 and len(record) == CONTEXT.size + FRAME_BYTES, BRIDGE_FAILURE)
                        return record

                    job = DrawJob(context, deadline, approve)
                    try:
                        yield admitted, job
                    finally:
                        job.close()
                finally:
                    if child.poll() is None:
                        child.kill()
        except (OSError, subprocess.SubprocessError) as error:
            raise QualificationFailure(BRIDGE_FAILURE) from error


def stage_draw_job(archive, profile, fixtures, job):
    stage_facts(archive, profile, fixtures, SLOTS)
    archive_file(archive, "draw-context", job.context)


def run_probe(sandbox, work, name, role, status, *, mounts=()):
    output = work / "grant-output"
    message = f"Poppler {name} control failed."
    try:
        observed = sandbox.execute(
            name, ["/probe", role], output, message, seconds=15, file_limit=NATIVE_OUTPUT_LIMIT,
            options=("--env", "LD_LIBRARY_PATH=/runtime", *mounts), include_stderr=True,
        )
        with output.open("rb") as report:
            data = report.read(NATIVE_OUTPUT_LIMIT + 1)
        if observed != status and data in FIXED_CALLER_FAILURES:
            raise QualificationFailure(f"{message} {data.decode('ascii').strip()}")
        require(observed == status and len(data) <= NATIVE_OUTPUT_LIMIT, message)
        return data
    finally:
        output.unlink(missing_ok=True)


def deliver(sandbox, work, name, grant, *, role="draw-grant", status=0, expected=ACCEPTED, extra=()):
    path = work / "private-draw-grant"
    try:
        # The task-owned container opens this read-only mount. The coordinator
        # never sends a grant through an argument, variable, or diagnostic.
        with path.open("xb") as stream:
            stream.write(grant)
        path.chmod(0o444)
        data = run_probe(
            sandbox, work, name, role, status,
            mounts=(*bind_readonly(path, "/draw-grant"), *extra),
        )
        require(data == expected, CALLER_FAILURE)
    finally:
        path.unlink(missing_ok=True)


def denied_dispatch(_grant):
    raise QualificationFailure("Poppler dispatched a denied or consumed draw job.")


def changed(data, offset):
    return data[:offset] + bytes([data[offset] ^ 1]) + data[offset + 1:]


def qualify_draw_job(sandbox, work, job):
    frame = run_probe(sandbox, work, "grant-plan", "facts", 0)
    require(len(frame) == FRAME_BYTES, CALLER_FAILURE)
    require(
        job.consume(frame, lambda grant: deliver(sandbox, work, "grant-consume", grant)),
        BRIDGE_FAILURE,
    )
    require(not job.consume(frame, denied_dispatch), CALLER_FAILURE)
    require(not (work / "private-draw-grant").exists(), CALLER_FAILURE)
    print(ACCEPTED.decode("ascii"), end="")
    print("Poppler consumed and removed the private grant and denied duplicate dispatch.")

    # Fault records are passed directly to the native qualification consumer to
    # exercise preallocation checks. They cannot be dispatched by DrawJob.
    record = job.context + frame
    controls = (
        ("grant-context", changed(record, 8)),
        ("grant-profile", changed(record, 48)),
        ("grant-settings", changed(record, 80)),
        ("grant-frame", changed(record, len(record) - 5)),
        ("grant-short", record[:-1]),
        ("grant-surplus", record + b"\0"),
    )
    for name, invalid in controls:
        deliver(sandbox, work, name, invalid, status=30, expected=DENIED)
    require(
        run_probe(sandbox, work, "grant-absent", "draw-grant", 30) == DENIED,
        CALLER_FAILURE,
    )

    stale = new_context(job.context[48:80], 0)
    path = work / "stale-context"
    path.write_bytes(stale)
    path.chmod(0o444)
    try:
        deliver(
            sandbox, work, "grant-stale", stale + frame, status=30, expected=DENIED,
            extra=bind_readonly(path, "/draw-context"),
        )
    finally:
        path.unlink()

    for name, role, status, expected in (
        ("grant-source", "draw-grant-source-deny", 27,
         b"Poppler facts source denied with zero bitmap allocations.\n"),
        ("grant-cancel", "draw-grant-cancel", 26,
         b"Poppler facts cancelled with zero bitmap allocations.\n"),
    ):
        deliver(sandbox, work, name, changed(record, 8), role=role, status=status, expected=expected)
    print("Poppler native handoff denied wrong context, profile, settings, frame, source, lengths, cancellation and expiry.")
    return frame


def qualify_bridge_denials(work, node, profile, frame):
    second_slot = 43 + DESCRIPTOR.size + SLOTS[0][2] * 221
    controls = (
        ("late", frame),
        ("wrong-review", frame),
        ("wrong-signal", frame),
        ("cancelled", frame),
        ("accept", changed(frame, second_slot + 5)),
        ("accept", changed(frame, 10)),
        ("accept", frame[:43] + frame[second_slot:] + frame[43:second_slot]),
        ("accept", frame[:-1]),
        ("accept", frame + b"\0"),
    )
    for control, rejected in controls:
        with admitted_grant(work, node, profile, control) as (_, job):
            require(not job.consume(rejected, denied_dispatch), BRIDGE_FAILURE)
            require(not job.consume(frame, denied_dispatch), BRIDGE_FAILURE)
    with admitted_grant(work, node, profile, stale=True) as (_, job):
        require(not job.consume(frame, denied_dispatch), BRIDGE_FAILURE)
    print("Poppler coordinator denied all invalid approvals and their retries.")
