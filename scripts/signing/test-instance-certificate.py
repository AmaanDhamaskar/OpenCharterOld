"""Isolated controls for offline certificate setup. All material is disposable."""

import os
from pathlib import Path
import re
import shutil
import signal
import stat
import struct
import subprocess
import sys
import tempfile
import time


# Isolated Python does not search the script directory for sibling modules.
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from certificate_test_support import (
    BUILD_ENV, ISOLATION_FAILURE, NATIVE, OFFLINE, PREPARE, ControlFailure, IsolationFailure,
    protect_process, run_private, run_suite,
)


if sys.platform == "linux":
    import resource


ISOLATION_FAILURE_BYTES = ISOLATION_FAILURE.encode() + b"\n"
ENV_MARKER = b"opencharter-disposable-environment-control"
GENERIC_FAILURE = b"Instance certificate setup failed.\n"
PASSPHRASE_FAILURE = b"Supply 64 random lowercase hex characters on private descriptor 3.\n"
INTERRUPTED = b"Instance certificate setup was interrupted.\n"
QUALIFICATION_FAILURE = b"Pinned OpenSSL runtime qualification failed.\n"
VERIFICATION_FAILURE = b"Staged instance certificate verification failed.\n"
PAUSE_QUALIFICATION = """\
set -eu
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
sleep 20 &
printf '%s %s\\n' "$$" "$!" > "$work/ready"
wait
"""

# Forward qualification and normal operations to the real CLI, but pause during
# export so tests can inspect metadata, inject an output, and exercise signals.
PAUSE_EXPORT = r"""
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv)
{
    if (argc > 2 && strcmp(argv[1], "pkcs12") == 0 && strcmp(argv[2], "-export") == 0) {
        FILE *marker = fopen("instance-seal.p12", "w");
        if (marker == NULL)
            return 1;
        fprintf(marker, "%ld\n", (long)getpid());
        if (fclose(marker) != 0 || raise(SIGSTOP) != 0)
            return 1;
        char override[4096];
        int length = snprintf(override, sizeof(override), "%s-inject", argv[0]);
        if (length < 0 || (size_t)length >= sizeof(override))
            return 1;
        if (access(override, F_OK) == 0)
            return 0;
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
        raise ControlFailure(f"Offline instance certificate control failed ({label}).")


def quiet_command(arguments, *, data=None, env=BUILD_ENV, timeout=30):
    return run_private(arguments, data=data, env=env, timeout=timeout, capture=True)


def prepare(prefix, dest, password=None, *, source_fd=None, control=()):
    env = dict(BUILD_ENV)
    for name in ("OPENSSL_CONF", "OPENSSL_MODULES", "SSL_CERT_FILE", "SSL_CERT_DIR"):
        env[name] = os.fsdecode(ENV_MARKER)
    args = [sys.executable, "-I", str(PREPARE), str(prefix), str(dest)]
    if control:
        args = [sys.executable, "-I", __file__, "--control", *control, str(prefix), str(dest)]
    if password is None and source_fd is None:
        return subprocess.Popen(
            args, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
    # The test driver moves its anonymous pipe or file to the dedicated descriptor.
    args = ["/usr/bin/bash", "-c", 'exec 3<&0 </dev/null; exec "$@"', "setup", *args]
    if source_fd is not None:
        return subprocess.Popen(
            args, env=env, stdin=source_fd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
    process = subprocess.Popen(
        args, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    process.stdin.write(password)
    process.stdin.close()
    process.stdin = None
    return process


def expect(process, outcome, label, timeout=120):
    try:
        out, err = process.communicate(timeout=timeout)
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
        env=OFFLINE,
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
                    return int(pid), marker
        time.sleep(0.02)
    raise ControlFailure("Offline instance certificate export pause control failed.")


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
            export_pid, _ = wait_for_export(parent, process)
            proc = Path(f"/proc/{export_pid}")
            secret = password.rstrip()
            for entry in ("cmdline", "environ"):
                record = (proc / entry).read_bytes()
                verify(secret not in record and ENV_MARKER not in record, "Private process metadata")
            verify(secret not in Path(f"/proc/{process.pid}/cmdline").read_bytes(),
                   "Private setup command line")
            limits = (proc / "limits").read_text()
            _, hard = resource.getrlimit(resource.RLIMIT_CORE)
            limit = 0 if hard == 0 else 1
            verify(re.search(rf"^Max core file size\s+{limit}\s+{limit}\s+bytes", limits, re.M),
                   "Non-dumping hard and soft limits survived OpenSSL exec")

            if control == "interruption":
                process.send_signal(signal.SIGTERM)
                outcome = INTERRUPTED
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


def test_incomplete_export(candidate, parent, password, valid_bundle, valid_cert):
    override = candidate / "bin/openssl-inject"
    override.touch()
    for control, bundle, certificate in (
        ("empty-bundle", b"", None),
        ("truncated-bundle", valid_bundle[:len(valid_bundle) // 2], valid_cert),
        ("trailing-bundle-data", valid_bundle + b"extra", valid_cert),
        ("wrong-leaf", valid_bundle, None),
        ("truncated-pem", valid_bundle, valid_cert[:-16]),
    ):
        destination = parent / control
        process = prepare(candidate, destination, password)
        try:
            export_pid, staged_bundle = wait_for_export(parent, process)
            staged_bundle.write_bytes(bundle)
            if certificate is not None:
                staged_bundle.with_name("instance-cert.pem").write_bytes(certificate)
            # The shim returns success without replacing the injected bytes.
            os.kill(export_pid, signal.SIGCONT)
            expect(process, VERIFICATION_FAILURE, control)
            verify(not destination.exists() and not list(parent.glob(".opencharter-seal-*")),
                   "Invalid staged output was published or left behind")
        finally:
            if process.poll() is None:
                process.terminate()
                process.communicate(timeout=10)


def test_default_acl(prefix, work, password, checker):
    parent = work / "default-acl"
    parent.mkdir(mode=0o700)
    # Linux POSIX ACL xattr v2: owner rwx, group r-x, other r-x.
    entries = ((0x01, 0o7), (0x04, 0o5), (0x20, 0o5))
    acl = struct.pack("<I", 2) + b"".join(
        struct.pack("<HHI", tag, mode, 0xFFFFFFFF) for tag, mode in entries
    )
    os.setxattr(parent, "system.posix_acl_default", acl)
    probe_dir = parent / "probe"
    probe_dir.mkdir(mode=0o700)
    probe = probe_dir / "pem-without-explicit-mode"
    probe.touch()
    verify(stat.S_IMODE(probe.stat().st_mode) == 0o644, "Default ACL overrides the private umask")
    shutil.rmtree(probe_dir)

    output = parent / "instance"
    expect(prepare(prefix, output, password), None, "Instance generation with default ACL")
    check_generated(prefix, output, password, checker)


def run_control(mode, *args):
    native = protect_process()
    *options, prefix, destination = args
    sys.argv = [str(PREPARE), prefix, destination]
    if mode == "collector":
        pattern, hard = options
        native.CORE_PATTERN = Path(pattern)
        if hard == "zero":
            resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    elif mode == "exec-core":
        os.chdir(destination)
        child = os.fork()
        if child == 0:
            os.execve(sys.executable, [sys.executable, "-I", "-c", "import os; os.abort()"], {})
        _, status = os.waitpid(child, 0)
        verify(os.WIFSIGNALED(status) and os.WTERMSIG(status) == signal.SIGABRT and
               not os.WCOREDUMP(status), "Exec crash must avoid core collection")
        return 0
    elif mode == "fifo-race":
        native.PASSPHRASE_TIMEOUT = 0.5
        original_select = native.select.select
        competing_reader = os.open("/proc/self/fd/3", os.O_RDONLY | os.O_NONBLOCK)
        drained = False

        def drain_ready(*select_args):
            nonlocal drained
            ready = original_select(*select_args)
            if ready[0] and not drained:
                verify(os.read(competing_reader, 1) == b"f", "Competing reader drained readiness")
                drained = True
            return ready

        native.select.select = drain_ready
        try:
            result = native.main()
            verify(drained, "Competing reader did not run")
            return result
        finally:
            os.close(competing_reader)
    elif mode in ("qualification-interrupt", "qualification-timeout"):
        native.RUNTIME_CHECK = Path(options[0])
        native.QUALIFICATION_TIMEOUT = 3 if mode == "qualification-timeout" else 15
    elif mode == "weak-rsa-key":
        original_openssl = native.openssl

        def generate_weak_key(cli, staging, arguments, pass_fds, cancellation):
            if arguments[0] == "req":
                # Change only the key size. The exporter still pairs the key and PEM.
                arguments = list(arguments)
                arguments[arguments.index("rsa:3072")] = "rsa:2048"
            original_openssl(cli, staging, arguments, pass_fds, cancellation)

        native.openssl = generate_weak_key
    elif mode == "post-publish":
        original_publish = native.publish

        def signal_after_rename(*publish_args):
            original_publish(*publish_args)
            signal.raise_signal(signal.SIGTERM)

        native.publish = signal_after_rename
    else:
        raise RuntimeError("Unknown control")
    return native.main()


def test_fifo_controls(prefix, work, parent, password):
    fifo = work / "disposable-fifo"
    os.mkfifo(fifo, 0o600)
    fifo.chmod(0o644)
    reader = os.open(fifo, os.O_RDONLY | os.O_NONBLOCK)
    try:
        with fifo.open("wb") as writer:
            writer.write(password)
        expect(prepare(prefix, parent / "unsafe-fifo", source_fd=reader), PASSPHRASE_FAILURE,
               "Shared FIFO must be rejected")
    finally:
        os.close(reader)
    verify(not (parent / "unsafe-fifo").exists(), "Shared FIFO created output")

    fifo.chmod(0o600)
    reader = os.open(fifo, os.O_RDONLY | os.O_NONBLOCK)
    try:
        with fifo.open("wb") as writer:
            os.set_blocking(reader, True)
            writer.write(b"f")
            writer.flush()
            expect(prepare(prefix, parent / "fifo-race", source_fd=reader, control=("fifo-race",)),
                   PASSPHRASE_FAILURE, "FIFO read deadline survived a competing reader", timeout=5)
    finally:
        os.close(reader)
    verify(not (parent / "fifo-race").exists(), "Drained FIFO created output")

    reader = os.open(fifo, os.O_RDONLY | os.O_NONBLOCK)
    try:
        with fifo.open("wb") as writer:
            writer.write(password)
        expect(prepare(prefix, parent / "private-fifo", source_fd=reader), None, "Private FIFO")
    finally:
        os.close(reader)


def test_collector_controls(prefix, work, parent):
    pattern = work / "synthetic-core-pattern"
    destination = parent / "collector"
    for value, hard, expected, label in (
        (None, "current", ISOLATION_FAILURE_BYTES, "Unreadable collector configuration"),
        (b"@/synthetic/core-collector\n", "current", ISOLATION_FAILURE_BYTES, "Socket collector"),
        (b"|/synthetic/core-collector\n", "zero", ISOLATION_FAILURE_BYTES, "Pipe with a zero hard limit"),
        (b"core\n", "zero", PASSPHRASE_FAILURE, "File collector with a zero hard limit"),
    ):
        if value is not None:
            pattern.write_bytes(value)
        expect(prepare(prefix, destination, control=("collector", str(pattern), hard)), expected, label)
        verify(not destination.exists(), "Collector control created output")


def test_qualification_cleanup(prefix, work, parent, password):
    verifier = work / "pause-verifier.sh"
    verifier.write_text(PAUSE_QUALIFICATION)
    for mode, outcome in (
        ("qualification-interrupt", INTERRUPTED), ("qualification-timeout", QUALIFICATION_FAILURE),
    ):
        destination = parent / mode
        process = prepare(prefix, destination, password, control=(mode, str(verifier)))
        try:
            deadline = time.monotonic() + 2
            pids = []
            while process.poll() is None and time.monotonic() < deadline:
                for marker in parent.glob(".opencharter-seal-*/.probe-*/tmp.*/ready"):
                    pids = marker.read_text().split()
                if len(pids) == 2:
                    break
                time.sleep(0.02)
            verify(len(pids) == 2 and all(pid.isdecimal() for pid in pids), "Qualification pause control")
            if mode == "qualification-interrupt":
                process.send_signal(signal.SIGTERM)
            expect(process, outcome, mode, timeout=10)
            verify(not any(Path("/proc", pid).exists() for pid in pids), "Qualification left descendants")
            verify(not destination.exists() and not list(parent.glob(".opencharter-seal-*")),
                   "Qualification left files")
        finally:
            if process.poll() is None:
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
    with protected_file.open("rb") as source:
        expect(prepare(prefix, second, source_fd=source), None, "Second instance generation")
    verify(check_generated(prefix, first, password, checker) !=
           check_generated(prefix, second, password, checker), "Fresh instance keys")

    cycle = b"0123456789abcdef"
    for protection in (
        None, b"", b"short\n", b"0" * 64 + b"\n", (cycle * 4) + b"\n",
        (cycle[:-1] * 5)[:64], password + b"extra\n", b"b" * 1024,
    ):
        invalid = parent / "invalid"
        expect(prepare(prefix, invalid, protection), PASSPHRASE_FAILURE, "Missing or weak protection")
        verify(not invalid.exists(), "Invalid protection created output")

    protected_file.chmod(0o644)
    with protected_file.open("rb") as source:
        expect(prepare(prefix, parent / "unsafe", source_fd=source), PASSPHRASE_FAILURE,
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

    test_fifo_controls(prefix, work, parent, password)
    test_collector_controls(prefix, work, parent)
    expect(prepare(prefix, work, control=("exec-core",)), None, "Core protection after exec")
    test_qualification_cleanup(prefix, work, parent, password)
    committed = parent / "publish-interrupted"
    expect(prepare(prefix, committed, password, control=("post-publish",)), None,
           "Signal at successful publication")
    check_generated(prefix, committed, password, checker)
    verify(not list(parent.glob(".opencharter-seal-*")), "Publication left staging behind")

    ineligible = parent / "weak-rsa-key"
    expect(prepare(prefix, ineligible, password, control=("weak-rsa-key",)),
           VERIFICATION_FAILURE, "Ineligible staged RSA key")
    verify(not ineligible.exists() and not list(parent.glob(".opencharter-seal-*")),
           "Ineligible staged output was published or left behind")

    candidate = work / "candidate"
    shutil.copytree(prefix, candidate)
    inject_export_controls(candidate, parent, password)
    test_incomplete_export(candidate, parent, password, saved, (first / "instance-cert.pem").read_bytes())
    test_default_acl(prefix, work, password, checker)


def test_prefix():
    if len(sys.argv) != 2:
        raise ValueError
    with tempfile.TemporaryDirectory(prefix="opencharter-instance-check-") as work_dir:
        tests(Path(sys.argv[1]).resolve(strict=True), Path(work_dir))


def main():
    if sys.argv[1:2] == ["--control"]:
        try:
            return run_control(*sys.argv[2:])
        except IsolationFailure:
            print(ISOLATION_FAILURE, file=sys.stderr)
        except (Exception, KeyboardInterrupt):
            print("Offline instance certificate controls could not run.", file=sys.stderr)
        return 1
    return run_suite(
        test_prefix,
        passed="Offline instance certificate controls passed.",
        failed="Offline instance certificate controls could not run.",
    )


if __name__ == "__main__":
    sys.exit(main())
