"""Process and diagnostic isolation for disposable certificate tests."""

from contextlib import suppress
import importlib.util
import os
from pathlib import Path
import signal
import subprocess
import sys


DIRECTORY = Path(__file__).resolve().parent
NATIVE = DIRECTORY.parents[1] / "packages/signing/native"
PREPARE = NATIVE / "prepare-instance-certificate.py"
ISOLATION_FAILURE = "The host cannot guarantee safe certificate process isolation."
OFFLINE = {
    "LC_ALL": "C",
    "OPENSSL_CONF": "/dev/null",
    "OPENSSL_MODULES": "/dev/null",
    "OPENSSL_ENGINES": "/dev/null",
    "SSL_CERT_FILE": "/dev/null",
    "SSL_CERT_DIR": "/dev/null",
}
BUILD_ENV = {**OFFLINE, "PATH": "/usr/bin:/bin"}


class IsolationFailure(Exception):
    pass


class ControlFailure(Exception):
    """A fixed diagnostic chosen by a test control."""


def load_setup():
    # Reuse the collector-aware guard used by T23 setup and T37 qualification.
    spec = importlib.util.spec_from_file_location("instance_certificate", PREPARE)
    setup = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(setup)
    return setup


def protect_process(setup=None):
    if sys.platform != "linux":
        raise IsolationFailure
    setup = load_setup() if setup is None else setup
    try:
        setup.protect_process()
    except setup.SetupError:
        raise IsolationFailure from None
    return setup


def run_private(args, *, data=None, env=OFFLINE, cwd=None, timeout=60, capture=False):
    # Native controls have no public output. Capture only when a test needs to
    # inspect its child's result, and never forward those bytes to the caller's log.
    output = subprocess.PIPE if capture else subprocess.DEVNULL
    with subprocess.Popen(
        args,
        stdin=subprocess.DEVNULL if data is None else subprocess.PIPE,
        stdout=output,
        stderr=output,
        cwd=cwd,
        env=env,
        start_new_session=True,
    ) as process:
        try:
            out, err = process.communicate(data, timeout=timeout)
        except (subprocess.TimeoutExpired, KeyboardInterrupt):
            with suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGKILL)
            process.wait()
            # The guard sets the harness as subreaper for its isolated children.
            with suppress(ChildProcessError):
                while True:
                    os.waitpid(-process.pid, 0)
            raise
    return subprocess.CompletedProcess(args, process.returncode, out, err)


def run_suite(controls, *, passed, failed):
    try:
        os.umask(0o077)
        protect_process()
        controls()
    except IsolationFailure:
        print(ISOLATION_FAILURE, file=sys.stderr)
        return 1
    except ControlFailure as error:
        print(error, file=sys.stderr)
        return 1
    except (Exception, KeyboardInterrupt):
        print(failed, file=sys.stderr)
        return 1
    print(passed)
    return 0
