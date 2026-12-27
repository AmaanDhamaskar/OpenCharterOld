"""Synthetic collector and private output controls for the certificate test harnesses."""

import ctypes
import importlib.util
import os
from pathlib import Path
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from unittest.mock import patch


sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from certificate_test_support import (
    CANCEL_SIGNALS, INTERRUPTED, ISOLATION_FAILURE, ControlFailure, IsolationFailure, load_setup,
    private_child, protect_process, run_private, run_suite,
)


SENTINEL = b"synthetic-certificate-diagnostic-control"
PASS = "Synthetic fixture passed."
FAIL = "Synthetic fixture failed."
PR_GET_DUMPABLE = 3


def require(condition, message):
    if not condition:
        raise ControlFailure(message)


def channel_fixture(capture, outcome):
    # Simulate an unexpected native diagnostic on both channels, including when
    # a fixture returns success. The marker is synthetic and passed via stdin only.
    result = run_private(
        [
            sys.executable, "-I", "-c",
            "import os, signal, sys; data = sys.stdin.buffer.read(); "
            "sys.stdout.buffer.write(data); sys.stderr.buffer.write(data); "
            "sys.stdout.flush(); sys.stderr.flush(); "
            "os.kill(os.getpid(), signal.SIGTERM) if sys.argv[1] == 'signal' "
            "else sys.exit(int(sys.argv[1]))",
            outcome,
        ],
        data=SENTINEL, capture=capture, timeout=5,
    )
    expected = SENTINEL if capture else None
    require(
        result.stdout == result.stderr == expected and result.returncode == 0,
        FAIL,
    )


def check_channels():
    cases = (
        ("0", 0, (PASS + "\n").encode(), b""),
        ("1", 1, b"", (FAIL + "\n").encode()),
        ("signal", 1, b"", (FAIL + "\n").encode()),
    )
    for capture in ("capture", "discard"):
        for outcome, status, out, err in cases:
            result = run_private(
                [sys.executable, "-I", __file__, "--channel", capture, outcome],
                capture=True, timeout=10,
            )
            require(
                result.returncode == status
                and result.stdout == out
                and result.stderr == err
                and SENTINEL not in result.stdout + result.stderr,
                "Certificate fixture channel containment control failed.",
            )


CANCELLATION_CHILD = """\
import os
from pathlib import Path
import signal
import sys

marker = Path(sys.argv[1])
reader, writer = os.pipe()
descendant = os.fork()
if descendant == 0:
    os.close(reader)
    if sys.argv[2] == "separate":
        os.setsid()
    os.write(writer, b"1")
    os.close(writer)
else:
    os.close(writer)
    if os.read(reader, 1) != b"1":
        sys.exit(1)
    os.close(reader)
    temporary = marker.with_suffix(".pending")
    temporary.write_text(f"{os.getpid()} {descendant}")
    temporary.replace(marker)
while True:
    signal.pause()
"""
T23_FAILURE = b"Offline instance certificate control failed (Synthetic diagnostic).\n"
T23_PASS = b"Offline instance certificate controls passed.\n"


def t23_channel_fixture(outcome):
    launcher = Path(__file__).with_name("test-instance-certificate.py")
    spec = importlib.util.spec_from_file_location("instance_certificate_controls", launcher)
    instance = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(instance)

    def exercise_launcher():
        with TemporaryDirectory() as directory:
            scratch = Path(directory)
            fixture = scratch / "synthetic-setup.py"
            fixture.write_text(
                "import os, sys\n"
                "data = os.read(3, 1024)\n"
                "if sys.argv[2] != 'quiet':\n"
                "    sys.stdout.buffer.write(data)\n"
                "    sys.stderr.buffer.write(data)\n"
                "sys.exit(int(sys.argv[2] == 'failure'))\n"
            )
            with patch.object(instance, "PREPARE", fixture):
                with instance.prepare(scratch, outcome, SENTINEL) as child:
                    result = child.result(5)
                    expected = b"" if outcome == "quiet" else SENTINEL
                    require(
                        result.returncode == int(outcome == "failure")
                        and result.stdout == expected and result.stderr == expected,
                        "Synthetic setup did not exercise both launcher channels.",
                    )
                    diagnostic = b"Fixed setup failure.\n" if outcome == "failure" else None
                    instance.expect(child, diagnostic, "Synthetic diagnostic", timeout=5)

    with patch.object(instance, "test_prefix", exercise_launcher):
        return instance.main()


def check_t23_channels():
    for outcome, status, out, err in (
        ("quiet", 0, T23_PASS, b""),
        ("success", 1, b"", T23_FAILURE),
        ("failure", 1, b"", T23_FAILURE),
    ):
        result = run_private(
            [sys.executable, "-I", __file__, "--t23-channel", outcome],
            capture=True, timeout=10,
        )
        require(
            result.returncode == status and result.stdout == out and result.stderr == err,
            "Instance certificate launcher diagnostic containment control failed.",
        )


def cancellation_fixture(parent, signum, session):
    signum = int(signum)
    parent = Path(parent)
    marker = parent / "children"
    launch = subprocess.Popen

    def cancel_during_launch(*args, **kwargs):
        child = launch(*args, **kwargs)
        deadline = time.monotonic() + 3
        while not marker.exists() and time.monotonic() < deadline:
            time.sleep(0.02)
        if marker.exists():
            signal.raise_signal(signum)
        return child

    with TemporaryDirectory(prefix="scratch-", dir=parent) as directory:
        with patch.object(subprocess, "Popen", cancel_during_launch):
            run_private(
                [sys.executable, "-I", "-c", CANCELLATION_CHILD, marker, session],
                cwd=directory, timeout=5,
            )
    raise ControlFailure("Synthetic fixture was not cancelled during child launch.")


def check_cancellation():
    for signum in CANCEL_SIGNALS:
        for session in ("same", "separate"):
            with TemporaryDirectory() as directory:
                parent = Path(directory)
                marker = parent / "children"
                command = [
                    sys.executable, "-I", __file__, "--cancel", parent, str(signum.value), session,
                ]
                # Inspect the suite before this outer context can clean up a regression.
                with private_child(command, capture=True) as child:
                    result = child.result(10)
                    require(marker.exists(), "Synthetic cancellation child did not become ready.")
                    pids = [int(pid) for pid in marker.read_text().split()]
                    require(
                        result.returncode == 1 and not result.stdout
                        and result.stderr == (INTERRUPTED + "\n").encode()
                        and len(pids) == 2 and not list(parent.glob("scratch-*"))
                        and not any(Path("/proc", str(pid)).exists() for pid in pids),
                        "Certificate fixture cancellation left processes or scratch.",
                    )


def collector_fixture(pattern, hard):
    import resource

    setup = load_setup()
    setup.CORE_PATTERN = Path(pattern)
    if hard == "zero":
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    try:
        protect_process(setup)
    except IsolationFailure:
        print(ISOLATION_FAILURE, file=sys.stderr)
        return 2
    # Check the parent separately. Exec resets dumpability, so confirm the hard
    # and soft limits on a fresh executable without attempting a dump.
    require(
        ctypes.CDLL(None).prctl(PR_GET_DUMPABLE, 0, 0, 0, 0) == 0,
        "The certificate fixture parent remained dumpable.",
    )
    soft, hard = resource.getrlimit(resource.RLIMIT_CORE)
    require(soft == hard and hard in (0, 1), "Unexpected certificate fixture core limits.")
    child = run_private(
        [
            sys.executable, "-I", "-c",
            "import resource, sys; limit = int(sys.argv[1]); "
            "sys.exit(resource.getrlimit(resource.RLIMIT_CORE) != (limit, limit))",
            str(hard),
        ],
        timeout=5,
    )
    require(child.returncode == 0, "Certificate fixture core limits did not survive exec.")
    return 0 if hard == 0 else 1


def check_collectors():
    import resource

    with TemporaryDirectory() as directory:
        pattern = Path(directory) / "synthetic-core-pattern"
        cases = [
            (None, "current", 2),
            (b"\n", "current", 2),
            (b"@/synthetic/collector\n", "current", 2),
            (b"|/synthetic/collector\n", "zero", 2),
            (b"core\n", "zero", 0),
        ]
        if resource.getrlimit(resource.RLIMIT_CORE)[1] == 1:
            cases.extend([
                (b"core\n", "current", 1),
                (b"|/synthetic/collector\n", "current", 1),
            ])
        for value, hard, status in cases:
            if value is not None:
                pattern.write_bytes(value)
            result = run_private(
                [sys.executable, "-I", __file__, "--collector", pattern, hard],
                capture=True, timeout=10,
            )
            require(
                result.returncode == status and not result.stdout
                and result.stderr == ((ISOLATION_FAILURE + "\n").encode() if status == 2 else b""),
                "Certificate fixture collector eligibility control failed.",
            )


def check_isolation():
    check_collectors()
    check_channels()
    check_t23_channels()
    check_cancellation()


def main():
    if sys.argv[1:2] == ["--channel"]:
        capture, outcome = sys.argv[2:]
        return run_suite(lambda: channel_fixture(capture == "capture", outcome), passed=PASS, failed=FAIL)
    if sys.argv[1:2] == ["--t23-channel"]:
        return t23_channel_fixture(sys.argv[2])
    if sys.argv[1:2] == ["--cancel"]:
        return run_suite(lambda: cancellation_fixture(*sys.argv[2:]), passed=PASS, failed=FAIL)
    if sys.argv[1:2] == ["--collector"]:
        return collector_fixture(*sys.argv[2:])
    return run_suite(
        check_isolation,
        passed="Certificate fixture process isolation controls passed.",
        failed="Certificate fixture process isolation controls could not run.",
    )


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (Exception, KeyboardInterrupt):
        print("Certificate fixture process isolation controls could not run.", file=sys.stderr)
        sys.exit(3)
