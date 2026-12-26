"""Isolated controls for offline certificate setup. All material is disposable."""

import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parents[2]
NATIVE = ROOT / "packages/signing/native"
PREPARE = NATIVE / "prepare-instance-certificate.py"
ENV_MARKER = b"opencharter-disposable-environment-control"
GENERIC_FAILURE = b"Instance certificate setup failed.\n"
PASSPHRASE_FAILURE = b"Supply 64 random lowercase hex characters on private descriptor 3.\n"

# Forward qualification and normal operations to the real CLI, but pause during
# export so tests can inspect process metadata and exercise failure and signals.
PAUSE_EXPORT = r"""
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv)
{
    if (argc > 1 && strcmp(argv[1], "pkcs12") == 0) {
        FILE *marker = fopen("instance-seal.p12", "w");
        if (marker == NULL)
            return 1;
        fprintf(marker, "%ld\n", (long)getpid());
        if (fclose(marker) != 0 || raise(SIGSTOP) != 0)
            return 1;
    }
    char cli[4096];
    int length = snprintf(cli, sizeof(cli), "%s-real", argv[0]);
    if (length < 0 || (size_t)length >= sizeof(cli))
        return 1;
    execv(cli, argv);
    return 1;
}
"""


def verify(condition, label):
    if not condition:
        raise RuntimeError(label)


def quiet_command(arguments, *, data=None, env=None, timeout=30):
    return subprocess.run(
        arguments,
        input=data,
        capture_output=True,
        env=env,
        timeout=timeout,
    )


def prepare(prefix, dest, password=None, *, source_file=None):
    env = dict(os.environ)
    for name in ("OPENSSL_CONF", "OPENSSL_MODULES", "SSL_CERT_FILE", "SSL_CERT_DIR"):
        env[name] = os.fsdecode(ENV_MARKER)
    args = [sys.executable, "-I", str(PREPARE), str(prefix), str(dest)]
    if password is None and source_file is None:
        return subprocess.Popen(args, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    # The test driver moves its anonymous pipe or file to the dedicated descriptor.
    args = ["/usr/bin/bash", "-c", 'exec 3<&0 </dev/null; exec "$@"', "setup", *args]
    if source_file is not None:
        with source_file.open("rb") as source:
            return subprocess.Popen(
                args, env=env, stdin=source, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            )
    process = subprocess.Popen(
        args, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    process.stdin.write(password)
    process.stdin.close()
    process.stdin = None
    return process


def expect(process, outcome, label):
    try:
        out, err = process.communicate(timeout=120)
    except subprocess.TimeoutExpired:
        process.kill()
        process.communicate()
        raise RuntimeError(label) from None
    verify((process.returncode == 0) == (outcome is None), label)
    verify(not out and err == (outcome or b""), label)


def cli_command(prefix, args, data=None):
    return quiet_command(
        [prefix / "bin/openssl", *args],
        data=data,
        env={
            "LC_ALL": "C", "OPENSSL_CONF": "/dev/null", "OPENSSL_MODULES": "/dev/null",
            "SSL_CERT_FILE": "/dev/null", "SSL_CERT_DIR": "/dev/null",
        },
    )


def check_generated(prefix, output, password, checker):
    cert = output / "instance-cert.pem"
    bundle = output / "instance-seal.p12"
    verify(stat.S_IMODE(output.stat().st_mode) == 0o700, "Destination mode")
    verify(set(output.iterdir()) == {cert, bundle}, "Destination files")
    for path in (cert, bundle):
        verify(path.is_file() and not path.is_symlink() and
               stat.S_IMODE(path.stat().st_mode) == 0o600, "Output mode")
        verify(password.rstrip() not in path.read_bytes(), "Password in output files")
    verify(quiet_command([checker, bundle, cert], data=password).returncode == 0,
           "Matching key, leaf, constraints, usage and validity")

    info = cli_command(prefix, ["pkcs12", "-in", bundle, "-noout", "-info", "-passin", "stdin"], password)
    verify(info.returncode == 0 and b"MAC: sha256, Iteration 100000" in info.stderr and
           b"Shrouded Keybag: PBES2, PBKDF2, AES-256-CBC, Iteration 100000" in info.stderr and
           b"Encrypted data: PBES2, PBKDF2, AES-256-CBC, Iteration 100000" in info.stderr,
           "Bundle protection")
    for wrong in (b"\n", b"disposable-wrong-password\n"):
        refused = cli_command(prefix, ["pkcs12", "-in", bundle, "-noout", "-passin", "stdin"], wrong)
        verify(refused.returncode != 0, "Incorrect or empty bundle password")
    identity = cli_command(prefix, ["x509", "-in", cert, "-noout", "-pubkey"])
    verify(identity.returncode == 0 and bool(identity.stdout), "Certificate public identity")
    return identity.stdout


def wait_for_export(parent, process):
    deadline = time.monotonic() + 100
    while process.poll() is None and time.monotonic() < deadline:
        for marker in parent.glob(".opencharter-seal-*/instance-seal.p12"):
            pid = marker.read_bytes().strip()
            if re.fullmatch(rb"[0-9]+", pid):
                status = Path(f"/proc/{int(pid)}/status")
                if re.search(r"^State:\s+T\b", status.read_text(), re.M):
                    return int(pid)
        time.sleep(0.02)
    raise RuntimeError("Export pause control")


def inject_export_controls(candidate, parent, password):
    real_cli = candidate / "bin/openssl-real"
    cli = candidate / "bin/openssl"
    cli.rename(real_cli)
    compiled = quiet_command(
        ["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-x", "c", "-", "-o", cli],
        data=PAUSE_EXPORT.encode(),
    )
    verify(compiled.returncode == 0, "Build export pause control")

    for control in ("child-failure", "interruption", "destination-race"):
        destination = parent / control
        process = prepare(candidate, destination, password)
        export_pid = None
        try:
            export_pid = wait_for_export(parent, process)
            proc = Path(f"/proc/{export_pid}")
            secret = password.rstrip()
            for entry in ("cmdline", "environ"):
                record = (proc / entry).read_bytes()
                verify(secret not in record and ENV_MARKER not in record, "Private process metadata")
            verify(secret not in Path(f"/proc/{process.pid}/cmdline").read_bytes(),
                   "Private setup command line")
            limits = (proc / "limits").read_text()
            verify(re.search(r"^Max core file size\s+0\s+0\s+bytes", limits, re.M),
                   "Core dumps disabled")

            if control == "interruption":
                process.send_signal(signal.SIGTERM)
                outcome = b"Instance certificate setup was interrupted.\n"
            else:
                if control == "child-failure":
                    os.kill(export_pid, signal.SIGKILL)
                else:
                    destination.symlink_to(parent / "absent")
                    os.kill(export_pid, signal.SIGCONT)
                outcome = GENERIC_FAILURE

            expect(process, outcome, control)
            verify(not list(parent.glob(".opencharter-seal-*")), "Failed setup left a staging directory")
            if control == "destination-race":
                verify(destination.is_symlink() and not destination.exists(), "A concurrent link changed")
                destination.unlink()
            else:
                verify(not destination.exists(), "Failed setup published a destination")
        finally:
            if process.poll() is None:
                if export_pid is not None:
                    try:
                        os.kill(export_pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                process.terminate()
                process.communicate(timeout=10)


def random_protection():
    while True:
        value = os.urandom(32).hex().encode()
        if len(set(value)) >= 12:
            return value + b"\n"


def tests(prefix, work):
    parent = work / "output"
    parent.mkdir(mode=0o700)
    checker = work / "check-instance-cert"
    compiled = quiet_command([
        "gcc", "-std=c11", "-Wall", "-Wextra", "-Werror",
        "-I", prefix / "include", NATIVE / "check-instance-certificate-test.c",
        prefix / "lib/libcrypto.a", "-pthread", "-ldl", "-o", checker,
    ])
    verify(compiled.returncode == 0, "Compile instance certificate check")

    password = random_protection()
    first, second = parent / "first", parent / "second"
    expect(prepare(prefix, first, password), None, "First instance generation")
    saved = (first / "instance-seal.p12").read_bytes()
    protected_file = work / "disposable-protection"
    protected_file.write_bytes(password.rstrip())
    expect(prepare(prefix, second, source_file=protected_file), None, "Second instance generation")
    verify(check_generated(prefix, first, password, checker) !=
           check_generated(prefix, second, password, checker), "Fresh instance keys")

    for protection in (None, b"", b"short\n", b"0" * 64 + b"\n", password + b"extra\n", b"b" * 1024):
        invalid = parent / "invalid"
        expect(prepare(prefix, invalid, protection), PASSPHRASE_FAILURE, "Missing or weak protection")
        verify(not invalid.exists(), "Invalid protection created output")

    protected_file.chmod(0o644)
    expect(prepare(prefix, parent / "unsafe", source_file=protected_file), PASSPHRASE_FAILURE,
           "Insecure password file")

    already_exists = b"The instance certificate destination already exists.\n"
    existing_file = parent / "existing-file"
    existing_file.touch()
    dangling = parent / "dangling"
    dangling.symlink_to(parent / "missing")
    for existing in (first, existing_file, dangling):
        expect(prepare(prefix, existing, password), already_exists, "Existing output")
    verify((first / "instance-seal.p12").read_bytes() == saved and existing_file.stat().st_size == 0 and
           dangling.is_symlink() and not dangling.exists(), "Existing output was changed")

    shared = work / "shared"
    shared.mkdir(mode=0o700)
    shared.chmod(0o750)
    expect(prepare(prefix, shared / "new", password),
           b"The destination parent must be operator-owned with mode 0700.\n",
           "Shared destination parent")
    verify(not list(shared.iterdir()), "Shared parent changed")

    alias = work / "alias"
    alias.symlink_to(parent, target_is_directory=True)
    expect(prepare(prefix, alias / "new", password), GENERIC_FAILURE, "Symlinked parent")
    expect(prepare(work / "absent-runtime", parent / "unqualified", password),
           b"Pinned OpenSSL runtime qualification failed.\n", "Unqualified runtime")
    verify(not (parent / "unqualified").exists() and not (parent / "new").exists(),
           "Refused path created output")

    candidate = work / "candidate"
    shutil.copytree(prefix, candidate)
    inject_export_controls(candidate, parent, password)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        with tempfile.TemporaryDirectory(prefix="opencharter-instance-check-") as work_dir:
            tests(Path(sys.argv[1]).resolve(strict=True), Path(work_dir))
    except RuntimeError as error:
        print(f"Offline instance certificate control failed: {error}", file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("Offline instance certificate controls could not run.", file=sys.stderr)
        sys.exit(1)
    print("Offline instance certificate controls passed.")
