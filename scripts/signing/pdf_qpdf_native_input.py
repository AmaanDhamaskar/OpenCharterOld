# SPDX-License-Identifier: AGPL-3.0-or-later
"""Exercise the private T228 pipes inside the synthetic native sandbox."""

from dataclasses import dataclass
import os
from select import POLLERR, POLLHUP, POLLIN, POLLNVAL, POLLOUT, poll
import signal
from struct import Struct, error as StructError
import sys
from time import monotonic_ns

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
from pdf_inspector_frame import FrameBudget, _HEADER, _MAX_FACTS_OVERHEAD
from pdf_inspector_preflight import _Preflight, _read_preflight
from pdf_inspector_projection import _project_preflight

MIB = 1024 * 1024
SECOND = 1_000_000_000
FIXTURE_LIMIT = 64 * 1024
JOB_HEADER = Struct(">8s32sH")
SLOT = Struct(">HI32s")
FIXTURE_SLOT = Struct(">II32s")
DRAW_INSPECTION = Struct(">32sQ")
PROJECTION_DIGEST_OFFSET = Struct(">8sHHIHHI").size
MAGIC = b"OCNPIP1\0"
INPUT, PROJECTION, CANCEL, RESULT, PULL = range(3, 8)
SHORT_READ_ACK = b"\xff"
WATCHED_SIGNALS = (signal.SIGHUP, signal.SIGINT, signal.SIGTERM)
_interrupted = False


class Denied(Exception):
    pass


class Expired(Denied):
    pass


class ControlFailed(Exception):
    def __init__(self, code):
        self.code = code


def require(condition):
    if not condition:
        raise Denied


class PipeIO:
    def __init__(self, deadline, *, cancel=None, quantum=4096):
        self.deadline = deadline
        self.cancel = cancel
        self.quantum = quantum

    def check(self):
        require(not _interrupted)
        left = self.deadline - monotonic_ns()
        if left <= 0:
            raise Expired
        if self.cancel is not None:
            cancellation = poll()
            cancellation.register(self.cancel, POLLIN)
            require(not cancellation.poll(0))
        return min(20, (left + 999_999) // 1_000_000)

    def wait(self, fd, events):
        ready = poll()
        ready.register(fd, events)
        if self.cancel is not None:
            ready.register(self.cancel, POLLIN)
        while True:
            states = dict(ready.poll(self.check()))
            self.check()
            require(self.cancel not in states)
            state = states.get(fd, 0)
            require(not state & (POLLERR | POLLNVAL))
            if state & (events | POLLHUP):
                return

    def readinto(self, fd, view):
        while True:
            self.wait(fd, POLLIN)
            try:
                return os.readv(fd, [view[:self.quantum]])
            except BlockingIOError:
                continue

    def exact(self, fd, size):
        data = bytearray(size)
        view = memoryview(data)
        offset = 0
        while offset < size:
            count = self.readinto(fd, view[offset:])
            require(count > 0)
            offset += count
        return bytes(data)

    def bounded(self, fd, limit):
        data = bytearray(limit + 1)
        view = memoryview(data)
        used = 0
        while used <= limit:
            count = self.readinto(fd, view[used:])
            if count == 0:
                return bytes(view[:used])
            used += count
        raise Denied

    def write(self, fd, data):
        view = memoryview(data)
        while view:
            self.wait(fd, POLLOUT)
            try:
                count = os.write(fd, view[:self.quantum])
            except BlockingIOError:
                continue
            require(count > 0)
            view = view[count:]


class FrameChannel:
    """Give the existing T139 reader EOF at the checked T94 record boundary."""

    def __init__(self, io, source_size):
        self.io = io
        self.header = memoryview(io.exact(INPUT, _HEADER.size))
        magic, version, reserved, facts, source = _HEADER.unpack(self.header)
        require((magic, version, reserved) == (b"OCPDFIN\0", 1, 0))
        require(source == source_size and 48 <= facts <= source + _MAX_FACTS_OVERHEAD)
        self.left = facts + source

    def readinto(self, view):
        self.io.check()
        if self.header:
            count = min(len(view), len(self.header))
            view[:count] = self.header[:count]
            self.header = self.header[count:]
            return count
        if not self.left:
            return 0
        count = self.io.readinto(INPUT, view[:self.left])
        self.left -= count
        return count

    def read(self, size):
        require(size == 1)
        byte = bytearray(1)
        return bytes(byte) if self.readinto(memoryview(byte)) else b""


def preflight(deadline, fault):
    io = PipeIO(deadline, cancel=CANCEL, quantum=127)
    magic, job_id, count = JOB_HEADER.unpack(io.exact(INPUT, JOB_HEADER.size))
    require(magic == MAGIC and 1 <= count <= 8)
    remaining = FrameBudget()
    source_balance = remaining.source_bytes
    slots = []
    for index in range(count):
        ordinal, size, digest = SLOT.unpack(io.exact(INPUT, SLOT.size))
        require(ordinal == index and 0 < size <= min(8 * MIB, source_balance))
        source_balance -= size
        slots.append((size, digest))
    require(fault != "preflight-exit")
    projection_id = bytes([job_id[0] ^ 1]) + job_id[1:] if fault == "crossed-job" else job_id
    io.write(PROJECTION, projection_id)
    projection_balance = 36 * MIB
    for ordinal, (size, digest) in enumerate(slots):
        result = _read_preflight(
            FrameChannel(io, size), expected_ordinal=ordinal, expected_document_count=count,
            remaining=remaining,
        )
        require(isinstance(result, _Preflight) and result.frame.source_digest == digest)
        io.check()
        projection = _project_preflight(result)
        require(isinstance(projection, bytes) and 0 < len(projection) <= projection_balance)
        projection_balance -= len(projection)
        remaining = result.frame.remaining
        del result
        if ordinal + 1 == count:
            require(io.bounded(INPUT, 0) == b"")
        if fault == "late-disagreement" and ordinal + 1 == count:
            offset = PROJECTION_DIGEST_OFFSET
            projection = projection[:offset] + bytes([projection[offset] ^ 1]) + projection[offset + 1:]
        io.write(PROJECTION, projection)
        del projection
    if fault == "extra-projection":
        io.write(PROJECTION, b"\x01")
    return 1 if fault == "late-exit" else 0


def redirect(mapping):
    # Duplicate before mapping over any pipe whose original fd is a destination.
    saved = [(os.dup(source), target) for source, target in mapping]
    null = os.open("/dev/null", os.O_RDWR)
    for standard in range(3):
        os.dup2(null, standard)
    for source, target in saved:
        os.dup2(source, target)
    os.closerange(max(target for _, target in saved) + 1, 32)


class JobProcesses:
    def __init__(self):
        self.fds = set()
        self.children = set()

    def pipe(self):
        pair = os.pipe2(os.O_CLOEXEC | os.O_NONBLOCK)
        self.fds.update(pair)
        return pair

    def close(self, *fds):
        for fd in fds:
            os.close(fd)
            self.fds.remove(fd)

    def start(self, mapping, run):
        pid = os.fork()
        if pid:
            self.children.add(pid)
            return pid
        try:
            redirect(mapping)
            for watched in WATCHED_SIGNALS:
                signal.signal(watched, signal.SIG_DFL)
            status = run()
        except BaseException:
            status = 1
        os._exit(status)

    def collect(self, pid):
        child, status = os.waitpid(pid, os.WNOHANG)
        if child:
            self.children.remove(child)
            return os.waitstatus_to_exitcode(status)
        return None

    def retire(self):
        self.close(*tuple(self.fds))
        for child in self.children:
            try:
                os.kill(child, signal.SIGKILL)
            except ProcessLookupError:
                pass
        for child in self.children:
            os.waitpid(child, 0)
        self.children.clear()


@dataclass(frozen=True)
class Control:
    fault: str = ""
    split: bool = False
    block: str = ""
    cancel: bool = False


def launch_preflight(deadline, fault):
    os.execve(
        sys.executable, [sys.executable, "-IBS", __file__, "preflight", str(deadline), fault],
        {"LD_LIBRARY_PATH": "/runtime:/python/lib", "LC_ALL": "C"},
    )


def native(deadline, fault, split):
    if fault == "native-exit":
        return 1
    mode = "set-input-split" if split else "set-input"
    os.execve("/probe", ["/probe", mode, str(deadline)], {"LD_LIBRARY_PATH": "/runtime", "LC_ALL": "C"})


def wait_children(io, job, children):
    statuses = {}
    while len(statuses) != len(children):
        for child in children:
            if child not in statuses:
                status = job.collect(child)
                if status is not None:
                    statuses[child] = status
        pause = poll()
        if len(statuses) != len(children):
            pause.poll(io.check())
    io.check()
    return tuple(statuses[child] for child in children)


def fill(fd):
    while True:
        try:
            os.write(fd, b"\0" * 4096)
        except BlockingIOError:
            return


def qualify(slots, wires, control, *, job_id=None, deadline=None):
    # The joined draw supplies its own job and absolute monotonic deadline.
    # Standalone controls retain their original deadlines.
    if deadline is None:
        deadline = monotonic_ns() + (SECOND if control.block else 5 * SECOND)
    if job_id is None:
        job_id = os.urandom(32)
    io = PipeIO(deadline)
    job = JobProcesses()
    result = b""
    credits = 0
    statuses = ()
    expired = False
    try:
        frame_in, frame_out = job.pipe()
        flight_in, flight_out = job.pipe()
        projection_in, projection_out = job.pipe()
        cancel_in, cancel_out = job.pipe()
        result_in, result_out = job.pipe()
        pull_in, pull_out = job.pipe()
        if control.block == "output":
            fill(result_out)
        if control.fault == "closed-result":
            job.close(result_in)
        preflight_pid = job.start(
            [(flight_in, INPUT), (projection_out, PROJECTION), (cancel_in, CANCEL)],
            lambda: launch_preflight(deadline, control.fault),
        )
        native_pid = job.start(
            [(frame_in, INPUT), (projection_in, PROJECTION), (cancel_in, CANCEL),
             (result_out, RESULT), (pull_out, PULL)],
            lambda: native(deadline, control.fault, control.split),
        )
        job.close(frame_in, flight_in, projection_in, projection_out, cancel_in, result_out, pull_out)

        expectation = JOB_HEADER.pack(MAGIC, job_id, len(slots)) + b"".join(slots)
        io.write(flight_out, expectation)
        io.write(frame_out, expectation)
        for ordinal, wire in enumerate(wires):
            require(io.exact(pull_in, 1) == bytes([ordinal]))
            credits += 1
            partial = ordinal == len(wires) - 1 and (control.cancel or control.block == "input")
            if control.split and ordinal == 0:
                # Withhold the rest of the header until the native read reports a short count.
                io.write(frame_out, wire[:11])
                require(io.exact(pull_in, 1) == SHORT_READ_ACK)
                io.write(frame_out, wire[11:])
            else:
                io.write(frame_out, wire[:11] if partial else wire)
            io.write(flight_out, wire[:11] if partial else wire)

        if control.fault == "extra-frame":
            io.write(frame_out, b"\x01")
        if control.fault == "extra-preflight":
            io.write(flight_out, b"\x01")
        if control.cancel:
            # Keep both frame writers open until the empty result and child exits are checked.
            job.close(cancel_out)
        elif control.block != "input":
            job.close(flight_out)
            if control.block != "trailing":
                job.close(frame_out)

        if control.fault == "closed-result":
            require(io.bounded(pull_in, 0) == b"")
            statuses = wait_children(io, job, (native_pid, preflight_pid))
        elif control.block == "output":
            # The result pipe has zero available space. Checking process status
            # first distinguishes backpressure from an earlier native failure.
            wait_children(io, job, (native_pid, preflight_pid))
            raise Denied
        else:
            result = io.bounded(result_in, len(job_id))
            require(io.bounded(pull_in, 0) == b"")
            statuses = wait_children(io, job, (native_pid, preflight_pid))
    except Expired:
        expired = True
    except (Denied, OSError):
        pass
    finally:
        job.retire()
    accepted = not _interrupted and not expired and result == job_id and statuses == (0, 0)
    return accepted, credits, result, statuses, expired


def fixture_slots(raw):
    view = memoryview(raw)
    slots, wires = [], []
    for ordinal in range(2):
        require(len(view) >= FIXTURE_SLOT.size)
        length, size, digest = FIXTURE_SLOT.unpack_from(view)
        view = view[FIXTURE_SLOT.size:]
        require(0 < size < length <= len(view))
        slots.append(SLOT.pack(ordinal, size, digest))
        wires.append(view[:length])
        view = view[length:]
    require(not view)
    return slots, wires


def check_controls():
    if not (sys.flags.isolated and sys.flags.no_site and os.getuid() == os.geteuid() == 65532):
        raise ControlFailed(2)
    signal.signal(signal.SIGPIPE, signal.SIG_IGN)
    try:
        os.set_blocking(0, False)
        slots, wires = fixture_slots(PipeIO(monotonic_ns() + 3 * SECOND).bounded(0, FIXTURE_LIMIT))
    except Expired as error:
        raise ControlFailed(3) from error
    except (Denied, OSError, ValueError) as error:
        raise ControlFailed(4) from error
    accepted, credits, _, statuses, expired = qualify(slots, wires, Control(split=True))
    if not (accepted and credits == 2 and statuses == (0, 0) and not expired):
        raise ControlFailed(10)

    controls = (
        (Control(), [wires[0], wires[1][:-1]]),
        (Control(), [wires[0], bytes(wires[1][:12]) + b"\xff" * 4 + wires[1][16:].tobytes()]),
        (Control(), list(reversed(wires))),
        (Control(fault="extra-frame"), wires),
        (Control(fault="extra-preflight"), wires),
        (Control(fault="extra-projection"), wires),
        (Control(fault="crossed-job"), wires),
        (Control(fault="preflight-exit"), wires),
        (Control(fault="native-exit"), wires),
        (Control(cancel=True), wires),
    )
    for index, (control, frames) in enumerate(controls, 11):
        accepted, credits, result, statuses, expired = qualify(slots, frames, control)
        if accepted or result or expired or (control.cancel and (credits != 2 or statuses != (1, 1))):
            raise ControlFailed(index)

    # Native completes the set, then the supervisor denies the nonzero
    # preflight exit even if the private native result reached the pipe.
    accepted, credits, result, statuses, expired = qualify(slots, wires, Control(fault="late-exit"))
    if accepted or credits != 2 or len(result) != 32 or statuses != (0, 1) or expired:
        raise ControlFailed(21)
    accepted, credits, result, statuses, expired = qualify(slots, wires, Control(fault="closed-result"))
    if accepted or credits != 2 or result or statuses != (1, 0) or expired:
        raise ControlFailed(22)
    for index, side in enumerate(("input", "trailing", "output"), 23):
        accepted, credits, result, _, expired = qualify(slots, wires, Control(block=side))
        if accepted or credits != 2 or result or not expired:
            raise ControlFailed(index)


def publish_receipt(receipt, deadline, fault):
    # Both children are reaped. PID 1 keeps its installed handlers for the
    # watched signals. CPython's low-level handler writes a signal byte even
    # when there is no further Python checkpoint before process exit.
    if fault == "late-cancel":
        signal.raise_signal(signal.SIGTERM)
    if _interrupted:
        return 2

    os.set_blocking(1, False)
    signal.set_wakeup_fd(1, warn_on_full_buffer=False)
    io = PipeIO(deadline)
    # Hex digits and the signal bytes occupy disjoint ranges on this channel.
    io.write(1, receipt.hex().encode("ascii"))
    if fault == "receipt-cancel":
        signal.raise_signal(signal.SIGTERM)
    if _interrupted:
        return 2
    io.check()
    if fault == "terminal-cancel":
        # Exercise the real handler after the last check and still exit zero.
        signal.raise_signal(signal.SIGTERM)
    return 0


def inspect_draw(fault):
    require(sys.flags.isolated and sys.flags.no_site and os.getuid() == os.geteuid() == 65532)
    signal.signal(signal.SIGPIPE, signal.SIG_IGN)
    os.set_blocking(0, False)
    intake = PipeIO(monotonic_ns() + 3 * SECOND)
    raw = intake.bounded(0, DRAW_INSPECTION.size + FIXTURE_LIMIT)
    job_id, deadline = DRAW_INSPECTION.unpack_from(raw)
    slots, wires = fixture_slots(memoryview(raw)[DRAW_INSPECTION.size:])
    control = Control(split=True)
    if fault == "wrong-job":
        job_id = bytes([job_id[0] ^ 1]) + job_id[1:]
    elif fault == "source-order":
        wires.reverse()
    elif fault == "source-digest":
        wires[1] = wires[1][:-1].tobytes() + bytes([wires[1][-1] ^ 1])
    elif fault == "late-disagreement":
        control = Control(fault=fault)
    elif fault == "failed-inspection":
        control = Control(fault="native-exit")
    elif fault == "cancel":
        control = Control(cancel=True)
    elif fault == "deadline":
        control = Control(block="trailing")
    else:
        require(fault in ("accept", "late-cancel", "receipt-cancel", "terminal-cancel"))
    accepted, credits, receipt, statuses, expired = qualify(
        slots, wires, control, job_id=job_id, deadline=deadline,
    )
    if fault in ("accept", "wrong-job", "late-cancel", "receipt-cancel", "terminal-cancel"):
        if not accepted or credits != len(slots):
            return 10 + credits
        return publish_receipt(receipt, deadline, fault)

    require(not accepted and not receipt and expired == (fault == "deadline"))
    if fault in ("late-disagreement", "cancel", "deadline"):
        require(credits == len(slots))
    if fault == "cancel":
        require(statuses == (1, 1))
    return 2


def interrupted(_number, _frame):
    global _interrupted
    _interrupted = True


if __name__ == "__main__":
    for watched in WATCHED_SIGNALS:
        signal.signal(watched, interrupted)
    try:
        if len(sys.argv) == 4 and sys.argv[1] == "preflight":
            sys.exit(preflight(int(sys.argv[2]), sys.argv[3]))
        if len(sys.argv) == 3 and sys.argv[1] == "inspected-draw":
            # The private channel uses unbuffered writes. Keep its low-level
            # cancellation handler active through exit, including after check().
            os._exit(inspect_draw(sys.argv[2]))
        require(len(sys.argv) == 1)
        check_controls()
    except ControlFailed as error:
        sys.exit(error.code)
    except (Denied, OSError, ValueError, MemoryError, StructError):
        sys.exit(1)
