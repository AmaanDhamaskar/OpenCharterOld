"""Process and diagnostic isolation for disposable certificate tests."""

from contextlib import ExitStack, contextmanager, suppress
import importlib.util
import os
from pathlib import Path
import signal
import subprocess
import sys
import time


DIRECTORY = Path(__file__).resolve().parent
NATIVE = DIRECTORY.parents[1] / "packages/signing/native"
PREPARE = NATIVE / "prepare-instance-certificate.py"
ISOLATION_FAILURE = "The host cannot guarantee safe certificate process isolation."
INTERRUPTED = "Certificate fixture controls were interrupted."
CANCEL_SIGNALS = (signal.SIGHUP, signal.SIGINT, signal.SIGTERM) if sys.platform == "linux" else ()
CHILDREN = Path("/proc/thread-self/children")
OFFLINE = {
    "LC_ALL": "C",
    "OPENSSL_CONF": "/dev/null",
    "OPENSSL_MODULES": "/dev/null",
    "OPENSSL_ENGINES": "/dev/null",
    "SSL_CERT_FILE": "/dev/null",
    "SSL_CERT_DIR": "/dev/null",
}
BUILD_ENV = {**OFFLINE, "PATH": "/usr/bin:/bin"}
_cancelled = False


class IsolationFailure(Exception):
    pass


class ControlFailure(Exception):
    """A fixed diagnostic chosen by a test control."""


def request_cancellation(_signum, _frame):
    global _cancelled
    # Defer interruption until the child and scratch have registered cleanup.
    _cancelled = True


def check_cancellation():
    if _cancelled:
        raise ControlFailure(INTERRUPTED)


def load_setup():
    # Reuse the collector-aware guard used by T23 setup and T37 qualification.
    spec = importlib.util.spec_from_file_location("instance_certificate", PREPARE)
    setup = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(setup)
    return setup


def protect_process(setup=None):
    if sys.platform != "linux" or not CHILDREN.is_file():
        raise IsolationFailure
    setup = load_setup() if setup is None else setup
    try:
        setup.protect_process()
    except setup.SetupError:
        raise IsolationFailure from None
    return setup


def memory_file():
    return os.fdopen(os.memfd_create("certificate-fixture"), "w+b")


def read_output(stream):
    if stream is not None:
        stream.seek(0)
        return stream.read()
    return None


class PrivateChild:
    def __init__(self, process, stdout, stderr):
        self.process = process
        self.pid = process.pid
        self.stdout = stdout
        self.stderr = stderr

    def exit_status(self):
        # Keep the leader waitable until cleanup has signalled its group.
        return os.waitid(os.P_PID, self.pid, os.WEXITED | os.WNOHANG | os.WNOWAIT)

    def wait(self, timeout, *, cancellable=True):
        deadline = time.monotonic() + timeout
        while True:
            if cancellable:
                check_cancellation()
            status = self.exit_status()
            if status is not None:
                return status
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise subprocess.TimeoutExpired(self.process.args, timeout)
            time.sleep(min(remaining, 0.02))

    def result(self, timeout):
        status = self.wait(timeout)
        returncode = status.si_status if status.si_code == os.CLD_EXITED else -status.si_status
        return subprocess.CompletedProcess(
            self.process.args, returncode, read_output(self.stdout), read_output(self.stderr),
        )


def reap_descendants():
    # Each suite runs one managed child at a time. Orphans from its process
    # group and any nested sessions become children of this subreaper.
    while True:
        try:
            reaped, _ = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            return
        if reaped:
            continue
        for value in CHILDREN.read_text().split():
            pid = int(value)
            with suppress(ProcessLookupError):
                os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)


@contextmanager
def private_child(args, *, stdin=subprocess.DEVNULL, env=OFFLINE, cwd=None, capture=False,
                  shutdown_timeout=0, pipe=False, pass_fds=()):
    check_cancellation()
    with ExitStack() as stack:
        # Anonymous files keep both streams private and let the child finish
        # even when a fixture emits more than a pipe can hold.
        out = stack.enter_context(memory_file()) if capture else None
        err = stack.enter_context(memory_file()) if capture else None
        stdout = subprocess.PIPE if pipe else out if capture else subprocess.DEVNULL
        stderr = subprocess.PIPE if pipe else err if capture else subprocess.DEVNULL
        process = subprocess.Popen(
            args, stdin=stdin, stdout=stdout, stderr=stderr, cwd=cwd, env=env,
            pass_fds=pass_fds, start_new_session=True,
        )
        child = PrivateChild(process, out, err)
        try:
            check_cancellation()
            yield child
        finally:
            try:
                if shutdown_timeout and child.exit_status() is None:
                    # The setup driver handles TERM and reaps its own child sessions.
                    with suppress(ProcessLookupError):
                        os.kill(child.pid, signal.SIGTERM)
                    with suppress(subprocess.TimeoutExpired):
                        child.wait(shutdown_timeout, cancellable=False)
            finally:
                with suppress(ProcessLookupError):
                    os.killpg(child.pid, signal.SIGKILL)
                process.wait()
                if pipe:
                    for stream in (process.stdin, process.stdout, process.stderr):
                        if stream is not None and stream is not stdin:
                            stream.close()
                reap_descendants()


def run_private(args, *, data=None, env=OFFLINE, cwd=None, timeout=60, capture=False):
    with ExitStack() as stack:
        stdin = subprocess.DEVNULL
        if data is not None:
            stdin = stack.enter_context(memory_file())
            stdin.write(data)
            stdin.seek(0)
        with private_child(args, stdin=stdin, env=env, cwd=cwd, capture=capture) as child:
            return child.result(timeout)


def run_suite(controls, *, passed, failed):
    global _cancelled
    _cancelled = False
    previous = {}
    try:
        for signum in CANCEL_SIGNALS:
            previous[signum] = signal.signal(signum, request_cancellation)
        os.umask(0o077)
        protect_process()
        check_cancellation()
        controls()
        check_cancellation()
    except IsolationFailure:
        print(ISOLATION_FAILURE, file=sys.stderr)
        return 1
    except ControlFailure as error:
        print(error, file=sys.stderr)
        return 1
    except (Exception, KeyboardInterrupt):
        print(failed, file=sys.stderr)
        return 1
    finally:
        for signum, handler in previous.items():
            signal.signal(signum, handler)
    print(passed)
    return 0
