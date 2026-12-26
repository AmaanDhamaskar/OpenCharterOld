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
SIGNALS = (signal.SIGHUP, signal.SIGINT, signal.SIGTERM)
DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
RUNTIME_CHECK = (
    Path(__file__).resolve().parents[3] / "scripts/signing/verify-openssl.sh"
)
OPENSSL_ENV = {
    "LC_ALL": "C",
    "OPENSSL_CONF": "/dev/null",
    "OPENSSL_MODULES": "/dev/null",
    "OPENSSL_ENGINES": "/dev/null",
    "SSL_CERT_FILE": "/dev/null",
    "SSL_CERT_DIR": "/dev/null",
}


def interrupt(_signum, _frame):
    for signum in SIGNALS:
        signal.signal(signum, signal.SIG_IGN)
    raise SetupError("Instance certificate setup was interrupted.")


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


def read_passphrase():
    diagnostic = "Supply 64 random lowercase hex characters on private descriptor 3."
    password = bytearray()
    deadline = time.monotonic() + 10
    try:
        source = os.fstat(PASSPHRASE_FD)
        private_file = (
            stat.S_ISREG(source.st_mode)
            and source.st_uid == os.geteuid()
            and not source.st_mode & 0o077
        )
        if not (private_file or stat.S_ISFIFO(source.st_mode)):
            raise SetupError(diagnostic)
        # Read at most one byte beyond the permitted length, including the optional LF.
        while len(password) <= PASSPHRASE_BYTES + 1:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([PASSPHRASE_FD], [], [], remaining)[0]:
                raise SetupError(diagnostic)
            chunk = os.read(PASSPHRASE_FD, PASSPHRASE_BYTES + 2 - len(password))
            if not chunk:
                break
            password.extend(chunk)
    except OSError:
        raise SetupError(diagnostic) from None
    finally:
        with contextlib.suppress(OSError):
            os.close(PASSPHRASE_FD)

    if password.endswith(b"\n"):
        password.pop()
    if re.fullmatch(rb"[0-9a-f]{64}", password) is None or len(set(password)) < 12:
        raise SetupError(diagnostic)
    return password


@contextlib.contextmanager
def password_pipe(password):
    read_fd, write_fd = os.pipe()
    try:
        try:
            # This write is smaller than PIPE_BUF and the fresh pipe is empty.
            os.write(write_fd, password + b"\n")
        finally:
            os.close(write_fd)
        yield f"fd:{read_fd}", read_fd
    finally:
        os.close(read_fd)


def qualify_openssl(prefix):
    if not os.path.isabs(prefix) or os.path.realpath(prefix) != prefix:
        raise SetupError("Use the absolute path of the qualified OpenSSL installation.")
    try:
        subprocess.run(
            ["/usr/bin/bash", str(RUNTIME_CHECK), prefix],
            env={"LC_ALL": "C", "PATH": "/usr/bin:/bin"},
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=60,
            check=True,
        )
    except (OSError, subprocess.SubprocessError):
        raise SetupError("Pinned OpenSSL runtime qualification failed.") from None
    return os.path.join(prefix, "bin/openssl")


def openssl(cli, staging, args, pass_fds):
    # No prompt, diagnostics, ambient settings or secret in a process argument.
    subprocess.run(
        [cli, *args],
        cwd=staging,
        env=OPENSSL_ENV,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        pass_fds=pass_fds,
        timeout=90,
        check=True,
    )


def create_bundle(cli, staging, password):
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
                    "-out", "instance-cert.pem",
                ],
                (key_fd, pass_fd),
            )
        with password_pipe(password) as (in_arg, in_fd):
            with password_pipe(password) as (out_arg, out_fd):
                openssl(
                    cli,
                    staging,
                    [
                        "pkcs12", "-export", "-inkey", key_path,
                        "-in", "instance-cert.pem", "-out", "instance-seal.p12",
                        "-passin", in_arg, "-passout", out_arg,
                        "-keypbe", "AES-256-CBC", "-certpbe", "AES-256-CBC",
                        "-macalg", "sha256", "-iter", "100000",
                    ],
                    (key_fd, in_fd, out_fd),
                )
    finally:
        os.close(key_fd)


def publish(staging, parent_fd, leaf):
    # A no-replace rename publishes both files together on the same filesystem.
    libc = ctypes.CDLL(None, use_errno=True)
    rename = libc.renameat2
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    rename_noreplace = 1
    if rename(parent_fd, os.fsencode(os.path.basename(staging)),
              parent_fd, os.fsencode(leaf), rename_noreplace) != 0:
        raise OSError(ctypes.get_errno(), "Could not publish the certificate destination")


def setup(prefix, destination):
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    for signum in SIGNALS:
        signal.signal(signum, interrupt)

    password = read_passphrase()
    try:
        with private_parent(destination) as (parent_fd, leaf):
            cli = qualify_openssl(prefix)
            # Install cleanup before unblocking interruption.
            with contextlib.ExitStack() as cleanup:
                previous = signal.pthread_sigmask(signal.SIG_BLOCK, SIGNALS)
                try:
                    staging = cleanup.enter_context(
                        tempfile.TemporaryDirectory(
                            dir=f"/proc/self/fd/{parent_fd}", prefix=".opencharter-seal-"
                        )
                    )
                finally:
                    signal.pthread_sigmask(signal.SIG_SETMASK, previous)
                create_bundle(cli, staging, password)
                publish(staging, parent_fd, leaf)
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
