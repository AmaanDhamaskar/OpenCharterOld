"""Prepare an offline instance certificate with the qualified OpenSSL CLI."""

import contextlib
import ctypes
import os
from pathlib import Path
import re
import resource
import select
import signal
import stat
import subprocess
import sys
import tempfile
import time


class SetupError(Exception):
    """An operator-facing diagnostic that contains no input data."""


PASSPHRASE_FD = 3
PASSPHRASE_BYTES = 64
PASSPHRASE_TIMEOUT = 10
QUALIFICATION_TIMEOUT = 60
POLL_INTERVAL = 0.1
CORE_PATTERN = Path("/proc/sys/kernel/core_pattern")
PR_SET_DUMPABLE = 4
PR_SET_CHILD_SUBREAPER = 36
SIGNALS = (signal.SIGHUP, signal.SIGINT, signal.SIGTERM)
DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
RUNTIME_CHECK = (
    Path(__file__).resolve().parents[3] / "scripts/signing/verify-openssl.sh"
)
CERTIFICATE = "instance-cert.pem"
BUNDLE = "instance-seal.p12"
STAGED_CHECK = Path(__file__).with_name("verify-staged-instance-certificate.c").resolve()
OPENSSL_ENV = {
    "LC_ALL": "C",
    "OPENSSL_CONF": "/dev/null",
    "OPENSSL_MODULES": "/dev/null",
    "OPENSSL_ENGINES": "/dev/null",
    "SSL_CERT_FILE": "/dev/null",
    "SSL_CERT_DIR": "/dev/null",
}


class Cancellation:
    def __init__(self):
        self.requested = False
        for signum in SIGNALS:
            signal.signal(signum, self.request)

    def request(self, _signum, _frame):
        # Defer cancellation to points where resources already have an owner.
        self.requested = True

    def check(self):
        if self.requested:
            raise SetupError("Instance certificate setup was interrupted.")


def protect_process():
    diagnostic = "The host cannot guarantee safe certificate process isolation."
    try:
        pattern = CORE_PATTERN.read_bytes()
        if not pattern.rstrip(b"\n") or pattern.startswith(b"@"):
            raise SetupError(diagnostic)
        _, hard = resource.getrlimit(resource.RLIMIT_CORE)
        if hard == 0 and pattern.startswith(b"|"):
            raise SetupError(diagnostic)
        # Linux's pipe collector aborts on the recursion sentinel 1. The ELF
        # file path also rejects 1 because it is below its minimum dump size.
        limit = 0 if hard == 0 else 1
        resource.setrlimit(resource.RLIMIT_CORE, (limit, limit))
        prctl = ctypes.CDLL(None, use_errno=True).prctl
        prctl.argtypes = (ctypes.c_int, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong)
        prctl.restype = ctypes.c_int
        if prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) or prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0):
            raise SetupError(diagnostic)
    except (AttributeError, OSError, ValueError):
        raise SetupError(diagnostic) from None


@contextlib.contextmanager
def private_parent(destination):
    parts = destination.split("/")
    if parts[0] or any(part in ("", ".", "..") for part in parts[1:]) or len(parts) < 2:
        raise SetupError("Use an absolute instance certificate destination.")
    parent_fd = os.open("/", DIRECTORY_FLAGS)
    try:
        for part in parts[1:-1]:
            next_fd = os.open(part, DIRECTORY_FLAGS, dir_fd=parent_fd)
            os.close(parent_fd)
            parent_fd = next_fd
        info = os.fstat(parent_fd)
        if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise SetupError("The destination parent must be operator-owned with mode 0700.")
        leaf = parts[-1]
        try:
            os.stat(leaf, dir_fd=parent_fd, follow_symlinks=False)
        except FileNotFoundError:
            yield parent_fd, leaf
        else:
            raise SetupError("The instance certificate destination already exists.")
    finally:
        os.close(parent_fd)


def read_passphrase(cancellation):
    diagnostic = "Supply 64 random lowercase hex characters on private descriptor 3."
    password = bytearray()
    deadline = time.monotonic() + PASSPHRASE_TIMEOUT
    try:
        source = os.fstat(PASSPHRASE_FD)
        if (
            not (stat.S_ISREG(source.st_mode) or stat.S_ISFIFO(source.st_mode))
            or source.st_uid != os.geteuid()
            or source.st_mode & 0o077
        ):
            raise SetupError(diagnostic)
        os.set_blocking(PASSPHRASE_FD, False)
        # Read at most one byte beyond the permitted length, including the optional LF.
        while len(password) <= PASSPHRASE_BYTES + 1:
            cancellation.check()
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise SetupError(diagnostic)
            if not select.select([PASSPHRASE_FD], [], [], min(remaining, POLL_INTERVAL))[0]:
                continue
            try:
                chunk = os.read(PASSPHRASE_FD, PASSPHRASE_BYTES + 2 - len(password))
            except BlockingIOError:
                continue
            if not chunk:
                break
            password.extend(chunk)

        if password.endswith(b"\n"):
            password.pop()
        if re.fullmatch(rb"[0-9a-f]{64}", password) is None or len(set(password)) < 12:
            raise SetupError(diagnostic)
        # Reject a repeating sequence even when its final repetition is partial.
        view = memoryview(password)
        if any(view[period:] == view[:-period] for period in range(1, len(view) // 2 + 1)):
            raise SetupError(diagnostic)
        return password
    except OSError:
        password[:] = bytes(len(password))
        raise SetupError(diagnostic) from None
    except SetupError:
        password[:] = bytes(len(password))
        raise
    finally:
        with contextlib.suppress(OSError):
            os.close(PASSPHRASE_FD)

@contextlib.contextmanager
def password_pipe(password):
    read_fd, write_fd = os.pipe()
    try:
        try:
            # This write is smaller than PIPE_BUF and the fresh pipe is empty.
            os.writev(write_fd, (password, b"\n"))
        finally:
            os.close(write_fd)
        yield f"fd:{read_fd}", read_fd
    finally:
        os.close(read_fd)


def run_child(args, *, cwd, env, timeout, cancellation, pass_fds=(), stdin=subprocess.DEVNULL):
    cancellation.check()
    with subprocess.Popen(
        args,
        cwd=cwd,
        env=env,
        stdin=stdin,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        pass_fds=pass_fds,
        start_new_session=True,
    ) as process:
        deadline = time.monotonic() + timeout
        try:
            while True:
                cancellation.check()
                # Keep the leader unreaped until we signal its group, so its PID
                # cannot be reused while any cleanup still refers to that group.
                if os.waitid(os.P_PID, process.pid, os.WEXITED | os.WNOHANG | os.WNOWAIT):
                    break
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(args, timeout)
                time.sleep(min(remaining, POLL_INTERVAL))
        finally:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGKILL)
            process.wait()
            # The setup process is the subreaper for orphaned group members.
            with contextlib.suppress(ChildProcessError):
                while True:
                    os.waitpid(-process.pid, 0)
        cancellation.check()
        if process.returncode:
            raise subprocess.CalledProcessError(process.returncode, args)


def qualify_openssl(prefix, staging, cancellation):
    if not os.path.isabs(prefix) or os.path.realpath(prefix) != prefix:
        raise SetupError("Use the absolute path of the qualified OpenSSL installation.")
    try:
        # Place the verifier's own mktemp workspace inside scratch we can remove
        # after reaping its whole process group, even if its EXIT trap cannot run.
        with tempfile.TemporaryDirectory(dir=staging, prefix=".probe-") as scratch:
            run_child(
                ["/usr/bin/bash", str(RUNTIME_CHECK), prefix],
                cwd=scratch,
                env={"LC_ALL": "C", "PATH": "/usr/bin:/bin", "TMPDIR": "."},
                timeout=QUALIFICATION_TIMEOUT,
                cancellation=cancellation,
            )
    except (OSError, subprocess.SubprocessError):
        raise SetupError("Pinned OpenSSL runtime qualification failed.") from None
    return os.path.join(prefix, "bin/openssl")


def openssl(cli, staging, args, pass_fds, cancellation):
    # No prompt, diagnostics, ambient settings or secret in a process argument.
    run_child(
        [cli, *args],
        cwd=staging,
        env=OPENSSL_ENV,
        pass_fds=pass_fds,
        timeout=90,
        cancellation=cancellation,
    )


def create_bundle(cli, staging, password, cancellation):
    # Explicit creation modes cap any inherited default ACL before OpenSSL writes.
    for filename in (CERTIFICATE, BUNDLE):
        fd = os.open(os.path.join(staging, filename), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            os.fchmod(fd, 0o600)
        finally:
            os.close(fd)

    # The encrypted intermediate key has no filesystem entry and closes on exit.
    key_fd = os.memfd_create("opencharter-instance-key", os.MFD_CLOEXEC)
    try:
        os.fchmod(key_fd, 0o600)
        key_path = f"/proc/self/fd/{key_fd}"
        with password_pipe(password) as (pass_arg, pass_fd):
            openssl(
                cli,
                staging,
                [
                    "req", "-new", "-x509", "-newkey", "rsa:3072", "-sha256",
                    "-days", "90",
                    "-batch", "-subj", "/CN=OpenCharter Instance Document Seal",
                    "-config", "/dev/null",
                    "-addext", "basicConstraints=critical,CA:FALSE",
                    "-addext", "keyUsage=critical,digitalSignature",
                    "-keyout", key_path,
                    "-passout", pass_arg,
                    "-out", CERTIFICATE,
                ],
                (key_fd, pass_fd),
                cancellation,
            )
        with password_pipe(password) as (in_arg, in_fd):
            with password_pipe(password) as (out_arg, out_fd):
                openssl(
                    cli,
                    staging,
                    [
                        "pkcs12", "-export", "-inkey", key_path,
                        "-in", CERTIFICATE, "-out", BUNDLE,
                        "-passin", in_arg, "-passout", out_arg,
                        "-keypbe", "AES-256-CBC", "-certpbe", "AES-256-CBC",
                        "-macalg", "sha256", "-iter", "100000",
                    ],
                    (key_fd, in_fd, out_fd),
                    cancellation,
                )
    finally:
        os.close(key_fd)


def verify_staged_bundle(prefix, staging, password, cancellation):
    try:
        with tempfile.TemporaryDirectory(dir=staging, prefix=".check-") as scratch:
            # Compile against the same qualified static library. The checker
            # imports the private key in memory and never exports it.
            run_child(
                [
                    "/usr/bin/gcc", "-std=c11", "-Wall", "-Wextra", "-Werror",
                    "-I", os.path.join(prefix, "include"), str(STAGED_CHECK),
                    str(STAGED_CHECK.with_name("bundle-inspection.c")),
                    str(STAGED_CHECK.with_name("certificate-policy.c")),
                    os.path.join(prefix, "lib/libcrypto.a"), "-pthread", "-ldl", "-o", "verify",
                ],
                cwd=scratch,
                env={"LC_ALL": "C", "PATH": "/usr/bin:/bin", "TMPDIR": "."},
                timeout=QUALIFICATION_TIMEOUT,
                cancellation=cancellation,
            )
            with password_pipe(password) as (_, pass_fd):
                run_child(
                    [f"./{os.path.basename(scratch)}/verify", BUNDLE, CERTIFICATE],
                    cwd=staging,
                    env=OPENSSL_ENV,
                    stdin=pass_fd,
                    timeout=90,
                    cancellation=cancellation,
                )
    except (OSError, subprocess.SubprocessError):
        raise SetupError("Staged instance certificate verification failed.") from None


def publish(staging, parent_fd, leaf, cancellation):
    # A no-replace rename publishes both files together on the same filesystem.
    libc = ctypes.CDLL(None, use_errno=True)
    rename = libc.renameat2
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    rename_noreplace = 1
    cancellation.check()
    if rename(parent_fd, os.fsencode(os.path.basename(staging)),
              parent_fd, os.fsencode(leaf), rename_noreplace) != 0:
        raise OSError(ctypes.get_errno(), "Could not publish the certificate destination")


def setup(prefix, destination):
    os.umask(0o077)
    cancellation = Cancellation()
    protect_process()
    cancellation.check()

    password = read_passphrase(cancellation)
    try:
        with private_parent(destination) as (parent_fd, leaf):
            with tempfile.TemporaryDirectory(
                dir=f"/proc/self/fd/{parent_fd}", prefix=".opencharter-seal-"
            ) as staging:
                os.chmod(staging, 0o700)
                cli = qualify_openssl(prefix, staging, cancellation)
                create_bundle(cli, staging, password, cancellation)
                verify_staged_bundle(prefix, staging, password, cancellation)
                # Once the rename succeeds, any handled signal leaves success intact.
                publish(staging, parent_fd, leaf, cancellation)
    finally:
        password[:] = bytes(len(password))


def main():
    if len(sys.argv) != 3:
        print("Usage: python3 -I prepare-instance-certificate.py OPENSSL_PREFIX DESTINATION", file=sys.stderr)
        return 1
    try:
        setup(sys.argv[1], sys.argv[2])
    except SetupError as error:
        print(error, file=sys.stderr)
        return 1
    except Exception:
        print("Instance certificate setup failed.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
