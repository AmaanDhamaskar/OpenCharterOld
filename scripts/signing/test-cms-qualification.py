#!/usr/bin/env python3
"""Compile the ephemeral fixture runner and exercise the pinned keyless verifier."""

import base64
from collections import Counter
from contextlib import contextmanager
from functools import partial
import hashlib
import importlib.util
from io import BytesIO
import os
from pathlib import Path
import re
import resource
import secrets
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory


DIRECTORY = Path(__file__).resolve().parent
NATIVE = DIRECTORY.parent.parent / "packages" / "signing" / "native"
CAPACITY = 32_768
PRIVATE_CHANNEL_FAILURE = "Private CMS qualification data appeared in a child process channel."
ISOLATION_FAILURE = "The host cannot guarantee safe CMS process isolation."
CHECK_TIME = "1900000000"
OFFLINE = {
    "LC_ALL": "C",
    "OPENSSL_CONF": "/dev/null",
    "OPENSSL_MODULES": "/dev/null",
    "OPENSSL_ENGINES": "/dev/null",
    "SSL_CERT_FILE": "/dev/null",
    "SSL_CERT_DIR": "/dev/null",
}
NO_DEFAULT_TRUST = ["-no-CAfile", "-no-CApath", "-no-CAstore"]
PEM_CERTIFICATE = re.compile(rb"-----BEGIN CERTIFICATE-----\n.+?-----END CERTIFICATE-----\n", re.S)


class QualificationFailure(Exception):
    pass


def require(condition, message):
    if not condition:
        raise QualificationFailure(message)


def require_private(sentinels, *channels):
    require(
        all(sentinel not in channel for sentinel in sentinels for channel in channels),
        PRIVATE_CHANNEL_FAILURE,
    )


def run(args, data=None, fds=(), *, env=OFFLINE, result_output=False, passwords=(), digests=()):
    sentinels = (*passwords, *digests)
    require_private(
        sentinels,
        b"\0".join(os.fsencode(arg) for arg in args),
        b"\0".join(os.fsencode(key) + b"=" + os.fsencode(value) for key, value in env.items()),
    )
    result = subprocess.run(
        args,
        input=data,
        stdin=subprocess.DEVNULL if data is None else None,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        pass_fds=fds,
        env=env,
        timeout=60,
        check=False,
    )
    # DER and the CMS attribute inspection intentionally contain the covered digest.
    require_private(sentinels, result.stderr)
    require_private(passwords if result_output else sentinels, result.stdout)
    return result


def digest_sentinels(digest):
    return digest, digest.hex().encode("ascii"), digest.hex().upper().encode("ascii")


def test_private_channels():
    # These disposable markers exercise the same subprocess boundary as both real children.
    password = b"disposable-cms-channel-control"
    digest = hashlib.sha256(b"CMS diagnostic control").digest()
    private_run = partial(run, passwords=(password,), digests=digest_sentinels(digest))
    echo = [
        sys.executable, "-I", "-c",
        "import sys; getattr(sys, sys.argv[1]).buffer.write(sys.stdin.buffer.read())",
    ]
    clean = private_run([*echo, "stderr"], b"Expected private diagnostic.")
    require(clean.returncode == 0 and clean.stderr == b"Expected private diagnostic.",
            "Private diagnostic control could not run.")
    result = private_run([*echo, "stdout"], digest, result_output=True)
    require(result.returncode == 0 and result.stdout == digest,
            "Private CMS result control could not run.")

    def expect_rejection(args, data=None, **options):
        try:
            private_run(args, data, **options)
        except QualificationFailure as exc:
            require(str(exc) == PRIVATE_CHANNEL_FAILURE, "Unexpected diagnostic control failure.")
            return
        raise QualificationFailure("A CMS process channel control accepted a private sentinel.")

    for sentinel in (password, digest.hex().encode("ascii")):
        # Preflight must reject these before creating a child with the sentinel.
        expect_rejection([*echo, "stderr", sentinel])
        expect_rejection([*echo, "stderr"], env={**OFFLINE, "CMS_CONTROL": sentinel.decode("ascii")})
    expect_rejection([*echo, "stderr"], env={**OFFLINE, b"CMS_CONTROL": digest})
    expect_rejection([*echo, "stderr"], password)
    expect_rejection([*echo, "stderr"], digest, result_output=True)
    expect_rejection([*echo, "stdout"], digest.hex().encode("ascii"))
    expect_rejection([*echo, "stdout"], password, result_output=True)


def certificate_process_guard():
    # Use the same Linux core-collector guard as offline instance certificate setup.
    path = NATIVE / "prepare-instance-certificate.py"
    spec = importlib.util.spec_from_file_location("instance_certificate", path)
    setup = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True
    spec.loader.exec_module(setup)
    try:
        setup.protect_process()
    except setup.SetupError:
        raise QualificationFailure(ISOLATION_FAILURE) from None
    return setup


def test_collector_controls(setup):
    with TemporaryDirectory() as scratch:
        pattern = Path(scratch) / "synthetic-core-pattern"
        cases = [
            (None, False, None),
            (b"\n", False, None),
            (b"@/synthetic/core-collector\n", False, None),
            (b"|/synthetic/core-collector\n", True, None),
            (b"core\n", True, 0),
        ]
        if resource.getrlimit(resource.RLIMIT_CORE)[1] == 1:
            cases.append((b"|/synthetic/core-collector\n", False, 1))
        for value, zero_hard_limit, expected_limit in cases:
            if value is not None:
                pattern.write_bytes(value)
            child = os.fork()
            if child == 0:
                try:
                    setup.CORE_PATTERN = pattern
                    if zero_hard_limit:
                        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
                    try:
                        setup.protect_process()
                    except setup.SetupError:
                        os._exit(int(expected_limit is not None))
                    limits = resource.getrlimit(resource.RLIMIT_CORE)
                    os._exit(int(limits != (expected_limit, expected_limit)))
                finally:
                    os._exit(1)
            _, status = os.waitpid(child, 0)
            require(status == 0, "CMS collector configuration control failed.")

        # A fresh exec resets dumpability just as it does for both fixture and verifier.
        # Exercise the inherited core limit against the actual runner's collector.
        child = os.fork()
        if child == 0:
            try:
                os.chdir(scratch)
                os.execve(sys.executable, [sys.executable, "-I", "-c", "import os; os.abort()"], OFFLINE)
            finally:
                os._exit(1)
        _, status = os.waitpid(child, 0)
        require(
            os.WIFSIGNALED(status) and os.WTERMSIG(status) == signal.SIGABRT
            and not os.WCOREDUMP(status) and list(Path(scratch).iterdir()) == [pattern],
            "Exec crash escaped CMS core collection protection.",
        )


def read_frame(frames, limit):
    header = frames.read(4)
    size = int.from_bytes(header, "big")
    require(len(header) == 4 and 0 < size <= limit, "Invalid qualification frame.")
    data = frames.read(size)
    require(len(data) == size, "Incomplete qualification frame.")
    return data


@contextmanager
def memory_file(data=b""):
    with os.fdopen(os.memfd_create("cms-qualification", os.MFD_CLOEXEC), "w+b") as file:
        os.fchmod(file.fileno(), 0o600)
        file.write(data)
        file.flush()
        file.seek(0)
        yield file


def fd_path(file):
    return f"/proc/self/fd/{file.fileno()}"


def verify_case(run_private, cli, content, der, public_certificates, anchor, expected_count):
    expected = PEM_CERTIFICATE.findall(public_certificates)
    require(len(expected) == expected_count, "Unexpected synthetic certificate count.")
    inspect = [cli, "cms", "-cmsout", "-inform", "DER"]
    canonical = run_private([*inspect, "-outform", "DER"], der, result_output=True)
    require(canonical.returncode == 0 and canonical.stdout == der, "Noncanonical CMS DER.")

    with memory_file() as certs:
        inspection = run_private(
            [*inspect, "-print", "-certsout", fd_path(certs)],
            der, (certs.fileno(),), result_output=True,
        )
        certs.seek(0)
        embedded = PEM_CERTIFICATE.findall(certs.read())
    require(inspection.returncode == 0 and Counter(embedded) == Counter(expected),
            "CMS certificate set differs from the selected path.")

    attributes = inspection.stdout
    require(
        attributes.count(b"(1.2.840.113549.1.9.4)") == 1
        and attributes.count(b"(1.2.840.113549.1.9.16.2.47)") == 1
        and b"(1.2.840.113549.1.9.16.2.12)" not in attributes
        and b"(1.2.840.113549.1.9.15)" not in attributes,
        "Unexpected CMS signed attributes.",
    )

    verify = [cli, "cms", "-verify", "-binary", "-inform", "DER", "-out", "/dev/null"]
    with memory_file(expected[0]) as leaf, memory_file(content) as original:
        pinned = [*verify, "-noverify", *NO_DEFAULT_TRUST, "-nointern", "-certfile", fd_path(leaf)]
        pair = (leaf.fileno(), original.fileno())
        good = run_private([*pinned, "-content", fd_path(original)], der, pair)
        missing = run_private(pinned, der, (leaf.fileno(),))
        require(good.returncode == 0 and missing.returncode != 0,
                "Pinned keyless verification did not require the original content.")

        with memory_file(anchor) as trust:
            cades = [*verify, "-cades", "-purpose", "any", "-attime", CHECK_TIME,
                     "-CAfile", fd_path(trust), "-no-CApath", "-no-CAstore"]
            qualified = run_private(
                [*cades, "-content", fd_path(original)], der, (trust.fileno(), original.fileno()),
            )
            require(qualified.returncode == 0, "Keyless CAdES verification failed.")

        changed = content[:-1] + bytes([content[-1] ^ 1])
        with memory_file(changed) as changed_content:
            bad = run_private(
                [*pinned, "-content", fd_path(changed_content)], der,
                (leaf.fileno(), changed_content.fileno()),
            )
        require(bad.returncode != 0, "Keyless verification accepted changed content.")


def cms_evidence_encodings(raw):
    yield raw
    yield base64.b64encode(raw)
    yield raw.hex().encode("ascii")
    yield raw.hex().upper().encode("ascii")


def verify_reports(run_private, cli, frames, *, sentinels=None):
    report_domain = b"opencharter:document-seal:qualification-report:v1\0"
    set_domain = b"opencharter:document-seal:certificate-set:v1\0"
    runtime = (
        b"opencharter:document-seal:runtime:openssl-3.5.10:"
        b"809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03:native-static-default-v1"
    )
    policy = (
        b"opencharter:document-seal:qualification-policy:pkcs12-t24-v1:"
        b"x509-t25-v1:cms-t37-v1:lifetime-capacity-t107-v1"
    )
    runtime_pin = hashlib.sha256(runtime).digest()
    policy_pin = hashlib.sha256(policy).digest()
    timestamp = int(CHECK_TIME)
    cases = {}
    fixtures = (
        ("selfSigned", 1, timestamp),
        ("equivalentNames", 1, timestamp),
        ("retained", 3, timestamp),
        ("fresh", 3, timestamp + 1),
        ("reordered", 3, timestamp),
        ("reprotected", 3, timestamp),
        ("changedChain", 3, timestamp),
        ("reissued", 3, timestamp),
    )
    for name, count, qualified_at in fixtures:
        report = read_frame(frames, 65_536 + 512)
        digest = read_frame(frames, 32)
        bundle = read_frame(frames, 32)
        bound = read_frame(frames, 4)
        certificates = [read_frame(frames, 65_536) for _ in range(count)]
        set_bytes = set_domain + bytes([count]) + b"".join(
            len(der).to_bytes(4, "big") + der for der in certificates
        )
        intervals = (
            [(-1, timestamp + 86_400)] if count == 1 else
            [(timestamp - span, timestamp + span) for span in (86_400, 129_600, 172_800)]
        )
        validity = b"".join(
            start.to_bytes(8, "big", signed=True) + end.to_bytes(8, "big", signed=True)
            for start, end in intervals
        )

        certificate_command = [cli, "x509", "-inform", "DER", "-noout"]
        if name == "equivalentNames":
            names = run_private(
                [*certificate_command, "-issuer", "-subject", "-nameopt", "RFC2253"], certificates[0],
            )
            lines = names.stdout.splitlines()
            fields = dict(line.split(b"=", 1) for line in lines)
            issuer = fields.get(b"issuer", b"")
            subject = fields.get(b"subject", b"")
            require(
                names.returncode == 0 and not names.stderr and len(lines) == 2
                and issuer.startswith(b"CN=") and subject.startswith(b"CN=") and issuer != subject,
                "Synthetic common names did not render differently.",
            )
        pem = run_private([*certificate_command, "-pubkey"], certificates[0])
        require(pem.returncode == 0 and not pem.stderr, "Fixture leaf public key could not be read.")
        der = run_private([cli, "pkey", "-pubin", "-outform", "DER"], pem.stdout)
        require(der.returncode == 0 and not der.stderr, "Fixture SPKI could not be encoded.")
        spki = hashlib.sha256(der.stdout).digest()
        pin = hashlib.sha256(certificates[0]).digest()
        certificate_set = hashlib.sha256(set_bytes).digest()
        expected = (
            report_domain + (qualified_at * 1000).to_bytes(8, "big") + b"\1\1" + bound
            + bundle + pin + spki + runtime_pin + policy_pin
            + certificate_set + set_bytes + validity
        )
        require(len(bundle) == 32 and len(bound) == 4 and 0 < int.from_bytes(bound, "big") <= CAPACITY,
                "Fixture report commitments are outside their bounds.")
        require(report == expected and digest == hashlib.sha256(expected).digest(),
                "Qualification report bytes or digest disagree with the public fixture encoding.")
        cases[name] = {
            "report": base64.b64encode(report).decode("ascii"),
            "expected": {
                "ownerCandidate": {
                    "leafPinSha256": pin.hex(),
                    "candidateExpiresAtMs": str(intervals[0][1] * 1000),
                    "sealProfile": "pdf-seal-v1",
                    "bundleSha256": bundle.hex(),
                    "certificateSetSha256": certificate_set.hex(),
                    "qualificationReportSha256": digest.hex(),
                },
                "qualifiedAtMs": str(qualified_at * 1000),
                "keyIdentitySha256": spki.hex(),
                "runtimeSha256": runtime_pin.hex(),
                "policySha256": policy_pin.hex(),
                "cmsDerUpperBound": int.from_bytes(bound, "big"),
                "windows": [
                    {"notBeforeSeconds": str(start), "notAfterSeconds": str(end)}
                    for start, end in intervals
                ],
            },
        }
        if sentinels is not None:
            for raw in (report, digest, bundle, pin, spki, certificate_set, runtime_pin, policy_pin, *certificates):
                sentinels.update(cms_evidence_encodings(raw))

    def commitments(name):
        expected = cases[name]["expected"]
        candidate = expected["ownerCandidate"]
        return (
            candidate["bundleSha256"], candidate["leafPinSha256"], expected["keyIdentitySha256"],
            candidate["certificateSetSha256"], candidate["qualificationReportSha256"],
        )

    original, fresh, reordered, reprotected, changed_chain, reissued = map(
        commitments, ("retained", "fresh", "reordered", "reprotected", "changedChain", "reissued"),
    )
    require(fresh[:4] == original[:4] and fresh[4] != original[4],
            "The later qualification did not bind the same candidate at its own time.")
    for changed in (reordered, reprotected):
        require(changed[0] != original[0] and changed[1:4] == original[1:4]
                and changed[4] != original[4],
                "Reordering or reprotecting changed the public identity or preserved the report.")
    require(changed_chain[1:3] == original[1:3],
            "The chain substitution changed the leaf or its public key.")
    require(changed_chain[3] != original[3],
            "The certificate-set digest did not bind the substituted chain.")
    require(changed_chain[4] != original[4],
            "The report digest did not bind the substituted chain.")
    require(reissued[1] != original[1] and reissued[2] == original[2]
            and reissued[3] != original[3] and reissued[4] != original[4],
            "The report did not preserve canonical key identity across reissuance.")
    require(not frames.read(1), "Unexpected trailing report fixture data.")
    return cases


def compile_fixture(prefix, scratch, name, *flags, invoke=run):
    fixture = Path(scratch) / name
    compiler = invoke([
        "/usr/bin/gcc", "-std=c11", "-Wall", "-Wextra", "-Werror",
        "-I", prefix / "include", "-I", NATIVE, NATIVE / "bundle-inspection.c",
        NATIVE / "certificate-policy.c", NATIVE / "cms-qualification.c",
        NATIVE / "qualification-report.c",
        DIRECTORY / f"{name}.c", prefix / "lib" / "libcrypto.a",
        *flags, "-pthread", "-ldl", "-o", fixture,
    ], env={**OFFLINE, "PATH": "/usr/bin:/bin"})
    require(compiler.returncode == 0, "CMS qualification fixtures could not be built.")
    linked = invoke(["/usr/bin/readelf", "-dW", fixture])
    require(linked.returncode == 0 and not re.search(rb"\(NEEDED\).*lib(?:crypto|ssl)\.so", linked.stdout),
            "CMS qualification fixtures depend on an unqualified shared library.")
    return fixture


def compile_report_fixture(prefix, scratch, *, invoke=run):
    return compile_fixture(
        prefix, scratch, "qualification-report-fixtures",
        "-Wl,--wrap=oc_inspect_exact_bundle", "-Wl,--wrap=OPENSSL_cleanse", "-Wl,--wrap=EVP_Digest",
        invoke=invoke,
    )


def qualify(prefix):
    build_env = {**OFFLINE, "PATH": "/usr/bin:/bin"}
    runtime = run(["/bin/bash", DIRECTORY / "verify-openssl.sh", prefix], env=build_env)
    require(runtime.returncode == 0, "A qualified OpenSSL prefix is required.")

    with TemporaryDirectory() as scratch:
        fixtures = compile_fixture(prefix, scratch, "cms-qualification-fixtures")
        capacity = compile_fixture(
            prefix, scratch, "cms-capacity-fixtures",
            "-Wl,--wrap=time", "-Wl,--wrap=CMS_final_digest", "-Wl,--wrap=CMS_ContentInfo_free",
        )
        reports = compile_report_fixture(prefix, scratch)
        # NUL, high-bit bytes and mixed line endings exercise binary mode.
        binary_prefix = b"\x00\xff\r\n\n\x80"
        content = binary_prefix + secrets.token_bytes(128 - len(binary_prefix))
        password = secrets.token_hex(32).encode("ascii")
        run_private = partial(
            run,
            passwords=(password, password.upper()),
            digests=digest_sentinels(hashlib.sha256(content).digest()),
        )
        generated = run_private([fixtures], password + content, result_output=True)
        require(generated.returncode == 0, "Native CMS controls failed.")
        measured = run_private([capacity], password)
        require(not measured.stdout and not measured.stderr,
                "The capacity fixture emitted unexpected output.")
        require(measured.returncode == 0, "Lifetime CMS capacity controls failed.")
        report_fixtures = run_private([reports], password)
        require(report_fixtures.returncode == 0 and not report_fixtures.stderr,
                "Native qualification report controls failed.")

    verify_reports(run_private, prefix / "bin" / "openssl", BytesIO(report_fixtures.stdout))
    # The issuer has exited. Only synthetic content, DER and public certificates
    # reach the independent verifier through stdin or anonymous descriptors.
    frames = BytesIO(generated.stdout)
    for expected_count in (1, 3):
        der = read_frame(frames, CAPACITY)
        public_certificates = read_frame(frames, CAPACITY)
        anchor = read_frame(frames, CAPACITY)
        verify_case(
            run_private, prefix / "bin" / "openssl", content, der,
            public_certificates, anchor, expected_count,
        )
    require(not frames.read(1), "Unexpected trailing qualification data.")


def main():
    try:
        require(len(sys.argv) == 2, "A qualified OpenSSL prefix is required.")
        os.umask(0o077)
        setup = certificate_process_guard()
        test_collector_controls(setup)
        test_private_channels()
        qualify(Path(sys.argv[1]).resolve(strict=True))
    except QualificationFailure as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (Exception, KeyboardInterrupt):
        print("CMS qualification could not complete.", file=sys.stderr)
        return 1
    print("Pinned detached CMS, lifetime capacity, qualification report and keyless verification passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
