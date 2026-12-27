"""Synthetic collector and private output controls for the certificate test harnesses."""

import ctypes
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory


sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from certificate_test_support import (
    ISOLATION_FAILURE, ControlFailure, IsolationFailure, load_setup,
    protect_process, run_private, run_suite,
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


def main():
    if sys.argv[1:2] == ["--channel"]:
        capture, outcome = sys.argv[2:]
        return run_suite(lambda: channel_fixture(capture == "capture", outcome), passed=PASS, failed=FAIL)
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
