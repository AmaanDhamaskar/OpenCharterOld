# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run the one-use T186 handoff in the synthetic qualification coordinator."""

from contextlib import contextmanager
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import time

from pdf_inspector_qualification import QualificationFailure, disable_network
from pdf_poppler_native_facts import (
    BRIDGE, DESCRIPTOR, fixture_environment, pinned_sources,
)
from pdf_qpdf_native_sandbox import bind_readonly, client_command


# Independently computed from the public synthetic PDFs, in approved order.
SLOTS = (
    (2352, "2c6ca2c3464ec5a540a64bd1c168591fe857783df192a6ca088289befc871813", 3),
    (2102, "f7eb7c48e43d48cc8571a06416748a97a64f5fce778775af9803084d5f6a6959", 2),
)
SOURCE_BYTES = sum(length for length, _, _ in SLOTS)
FIRST_DOCUMENT_END = 43 + DESCRIPTOR.size + SLOTS[0][2] * 221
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


def new_context(profile, deadline, job_id=None):
    if job_id is None:
        job_id = os.urandom(32)
    return CONTEXT.pack(b"OCPDRAW\x01", job_id, deadline, profile, SETTINGS)


class DrawJob:
    """The live coordinator owns the only callable capability for this attempt."""

    def __init__(self, context, deadline, approve):
        self.context = context
        self.deadline = deadline
        self._approve = approve
        self._cancelled = False

    def cancel(self):
        self._cancelled = True

    @property
    def cancelled(self):
        return self._cancelled

    def may_grant(self):
        return not self.cancelled and now_ms() < self.deadline

    def close(self):
        self._approve = None

    def consume(self, frame, dispatch):
        approve = self._approve
        # Taking the private capability is terminal even if approval, validation,
        # dispatch, or teardown fails. A previous result cannot issue a new grant.
        self.close()
        if approve is None or not self.may_grant():
            return False
        grant = approve(self, frame)
        if grant is None or not self.may_grant():
            return False
        require(grant == self.context + frame and len(frame) == FRAME_BYTES, BRIDGE_FAILURE)
        dispatch(grant)
        return True


def bridge_input(output, child, inspection):
    expected = SOURCE_BYTES + (4 if inspection else 0)
    limit = SOURCE_BYTES + 4 + inspection.INPUT_LIMIT if inspection else SOURCE_BYTES
    start_deadline = time.monotonic() + 20
    while True:
        record = os.pread(output.fileno(), limit + 1, 0)
        require(child.poll() is None and time.monotonic() < start_deadline, BRIDGE_FAILURE)
        require(len(record) <= limit, BRIDGE_FAILURE)
        if len(record) >= expected:
            if inspection:
                length = struct.unpack_from(">I", record, SOURCE_BYTES)[0]
                require(0 < length <= inspection.INPUT_LIMIT, BRIDGE_FAILURE)
                expected = SOURCE_BYTES + 4 + length
            if len(record) >= expected:
                require(len(record) == expected, BRIDGE_FAILURE)
                return record[:SOURCE_BYTES], record[SOURCE_BYTES + 4:], expected
        time.sleep(0.05)


@contextmanager
def admitted_grant(work, node, profile, control="accept", *, stale=False, inspection=None):
    if inspection is None:
        deadline = 0 if stale else now_ms() + 120_000
        context = new_context(profile, deadline)
        role, output_limit = "--grant", BRIDGE_OUTPUT_LIMIT
    else:
        require(not stale, BRIDGE_FAILURE)
        context, deadline = inspection.context(profile)
        role = "--inspected-grant"
        output_limit = BRIDGE_OUTPUT_LIMIT + 4 + inspection.INPUT_LIMIT
    command = client_command([node, BRIDGE, role, context.hex(), control], output_limit)
    with tempfile.TemporaryFile(dir=work) as output:
        try:
            with subprocess.Popen(
                command, cwd=work, env=fixture_environment(work), stdin=subprocess.PIPE,
                stdout=output, stderr=subprocess.DEVNULL, preexec_fn=disable_network,
            ) as child:
                try:
                    admitted, frames, record_end = bridge_input(output, child, inspection)
                    # Independent input pins apply to the bytes returned by T61,
                    # as well as those compiled into the native plan executable.
                    first, _ = pinned_sources(admitted, SLOTS)
                    require(
                        b"/CropBox [1.125 2.125 1.5 2.5] /Rotate 0 /Contents 6 0 R" in first
                        and b"\n6 0 obj\n<< /Length 4 >>\nstream\nq\nQ\n\nendstream\nendobj\n" in first,
                        "Poppler fractional 1x1 fixture must be blank.",
                    )

                    def approve(job, frame):
                        require(len(frame) <= FRAME_BYTES + 1, BRIDGE_FAILURE)
                        if inspection is not None:
                            checked = inspection.check(job, admitted, frames)
                            require(child.poll() is None and not os.pread(output.fileno(), 1, record_end),
                                    BRIDGE_FAILURE)
                            if not checked or not job.may_grant():
                                return None
                        child.communicate(frame, timeout=20)
                        record = os.pread(output.fileno(), CONTEXT.size + FRAME_BYTES + 1, record_end)
                        if child.returncode == 2 and not record:
                            return None
                        require(child.returncode == 0 and len(record) == CONTEXT.size + FRAME_BYTES, BRIDGE_FAILURE)
                        return record

                    job = DrawJob(context, deadline, approve)
                    try:
                        yield admitted, job
                        if job.cancelled:
                            # Also verify refusal left the bridge waiting for its plan.
                            require(child.poll() is None and not os.pread(output.fileno(), 1, record_end),
                                    BRIDGE_FAILURE)
                    finally:
                        job.close()
                finally:
                    if child.poll() is None:
                        child.kill()
        except (OSError, subprocess.SubprocessError) as error:
            raise QualificationFailure(BRIDGE_FAILURE) from error


@contextmanager
def native_context(work, context):
    with tempfile.NamedTemporaryFile(dir=work) as state:
        state.write(context)
        state.flush()
        path = Path(state.name)
        # Only the state file is accessible to the non-root consumer. Its
        # enclosing scratch directory remains private to the coordinator.
        path.chmod(0o666)
        try:
            yield path
        finally:
            # Also retire the inode if launch fails or the consumer dies
            # before claiming it. A bind mount may outlive the path.
            os.ftruncate(state.fileno(), 0)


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


@contextmanager
def delivery_mounts(work, context, grant):
    path = work / "private-draw-grant"
    flag, spec = bind_readonly(context, "/draw-context")
    mounts = [flag, spec.removesuffix(",readonly")]
    try:
        if grant is not None:
            # Only the per-job state file is writable. Grant bytes stay on a
            # read-only mount and never enter arguments, variables, or diagnostics.
            with path.open("xb") as stream:
                stream.write(grant)
            path.chmod(0o444)
            mounts.extend(bind_readonly(path, "/draw-grant"))
        yield mounts
    finally:
        path.unlink(missing_ok=True)


def deliver(sandbox, work, name, context, grant, *, role="draw-grant", status=0, expected=ACCEPTED):
    with delivery_mounts(work, context, grant) as mounts:
        data = run_probe(sandbox, work, name, role, status, mounts=mounts)
        require(data == expected and context.stat().st_size == 0, CALLER_FAILURE)

def denied_dispatch(_grant):
    raise QualificationFailure("Poppler dispatched a denied or consumed draw job.")


def changed(data, offset):
    return data[:offset] + bytes([data[offset] ^ 1]) + data[offset + 1:]


def qualify_draw_job(sandbox, work, job):
    frame = run_probe(sandbox, work, "grant-plan", "facts", 0)
    require(len(frame) == FRAME_BYTES, CALLER_FAILURE)
    # The last page in slot 0 is the blank crop with two fractional edges.
    require(struct.unpack_from(">HH", frame, FIRST_DOCUMENT_END - 5) == (1, 1), CALLER_FAILURE)

    def dispatch(grant):
        with native_context(work, job.context) as context:
            deliver(sandbox, work, "grant-consume", context, grant)
            # Keep the exact bytes and state inode, but launch a fresh consumer.
            deliver(sandbox, work, "grant-replay", context, grant, status=30, expected=DENIED)
        require(not context.exists(), CALLER_FAILURE)

    require(job.consume(frame, dispatch), BRIDGE_FAILURE)
    require(not job.consume(frame, denied_dispatch), CALLER_FAILURE)
    require(not (work / "private-draw-grant").exists(), CALLER_FAILURE)
    print(ACCEPTED.decode("ascii"), end="")
    print("Poppler denied identical native replay and duplicate coordinator dispatch.")

    # A fresh state file for each fault proves it is denied before allocation
    # and that even a rejected first delivery consumes the native context.
    profile = CONTEXT.unpack(job.context)[3]
    controls = (
        ("grant-context", lambda record: changed(record, 8)),
        ("grant-profile", lambda record: changed(record, 48)),
        ("grant-settings", lambda record: changed(record, 80)),
        ("grant-frame", lambda record: changed(record, len(record) - 5)),
        ("grant-short", lambda record: record[:-1]),
        ("grant-surplus", lambda record: record + b"\0"),
        ("grant-absent", lambda _record: None),
        ("grant-stale", lambda record: record),
    )
    for name, corrupt in controls:
        deadline = 0 if name == "grant-stale" else now_ms() + 120_000
        live = new_context(profile, deadline)
        with native_context(work, live) as context:
            deliver(sandbox, work, name, context, corrupt(live + frame), status=30, expected=DENIED)

    for role, status, expected in (
        ("draw-grant-source-deny", 27,
         b"Poppler facts source denied with zero bitmap allocations.\n"),
        ("draw-grant-cancel", 26,
         b"Poppler facts cancelled with zero bitmap allocations.\n"),
    ):
        live = new_context(profile, now_ms() + 120_000)
        with native_context(work, live) as context:
            deliver(sandbox, work, role, context, live + frame, role=role, status=status, expected=expected)
    print("Poppler native handoff denied wrong context, profile, settings, frame, source, lengths, cancellation and expiry.")
    return frame


def qualify_bridge_denials(work, node, profile, frame):
    second_slot = FIRST_DOCUMENT_END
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
