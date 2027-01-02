#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Qualify detached CMS, exact receipts, and native report reader interoperability."""

import base64
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import partial
import hashlib
import importlib.util
from io import BytesIO
import json
import os
from pathlib import Path
import re
import secrets
import selectors
import signal
import ssl
import subprocess
import sys
import time
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import certificate_test_support as isolation
import pdfbox_runtime as runtime
import pdfbox_writer_agreement as writer
from pdfbox_coverage import check_coverage, compile_reader, TOKEN_BYTES


DIRECTORY = runtime.DIRECTORY
PRIVATE_FAILURE = "Private CMS receipt fixture process failed."
MAX_DIAGNOSTICS = 64 * 1024
PRIVATE_SECONDS = 25
MAX_REPORT_REQUEST = 768 * 1024
REPORT_READER_FAILURE = b"Qualification report reader fixture failed.\n"


def require(ok, diagnostic):
    if not ok:
        raise isolation.ControlFailure(diagnostic)


@contextmanager
def fixture_phase(label):
    try:
        yield
    except (isolation.ControlFailure, runtime.QualificationFailure):
        raise
    except (KeyError, TypeError, ValueError):
        raise isolation.ControlFailure(f"Invalid synthetic data during {label}.") from None
    except Exception:
        raise isolation.ControlFailure(f"CMS receipt qualification failed during {label}.") from None


def cms_support():
    spec = importlib.util.spec_from_file_location(
        "cms_qualification", DIRECTORY / "test-cms-qualification.py",
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def pipe_result(args, data, fds, work, env, maximum):
    outputs = {"stdout": bytearray(), "stderr": bytearray()}
    limits = {"stdout": maximum, "stderr": MAX_DIAGNOSTICS}
    input_pipe = subprocess.DEVNULL if data is None else subprocess.PIPE
    deadline = time.monotonic() + PRIVATE_SECONDS
    try:
        with isolation.private_child(
            args, stdin=input_pipe, env=env, cwd=work, pipe=True, pass_fds=fds,
        ) as child, selectors.DefaultSelector() as selector:
            process = child.process
            selector.register(process.stdout, selectors.EVENT_READ, "stdout")
            selector.register(process.stderr, selectors.EVENT_READ, "stderr")
            if data is not None:
                selector.register(process.stdin, selectors.EVENT_WRITE, "stdin")
            offset = 0
            while selector.get_map():
                isolation.check_cancellation()
                remaining = deadline - time.monotonic()
                require(remaining > 0, PRIVATE_FAILURE)
                for key, _ in selector.select(min(remaining, 0.1)):
                    if key.data == "stdin":
                        try:
                            offset += os.write(key.fd, data[offset:offset + 4096])
                        except BrokenPipeError:
                            selector.unregister(key.fileobj)
                            key.fileobj.close()
                            continue
                        if offset == len(data):
                            selector.unregister(key.fileobj)
                            key.fileobj.close()
                        continue

                    output = outputs[key.data]
                    limit = limits[key.data]
                    chunk = os.read(key.fd, min(64 * 1024, limit + 1 - len(output)))
                    if chunk:
                        output.extend(chunk)
                        require(len(output) <= limit, PRIVATE_FAILURE)
                    else:
                        selector.unregister(key.fileobj)
            status = child.wait(max(0, deadline - time.monotonic()))
            code = status.si_status if status.si_code == os.CLD_EXITED else -status.si_status
            require(data is None or offset == len(data) or code != 0, PRIVATE_FAILURE)
            return subprocess.CompletedProcess(
                args, code, bytes(outputs["stdout"]), bytes(outputs["stderr"]),
            )
    except (OSError, subprocess.TimeoutExpired):
        raise isolation.ControlFailure(PRIVATE_FAILURE) from None


def private_runner(cms, work, args, data=None, fds=(), *, result_output=False,
                   passwords=(), digests=(), node=False):
    env = {**runtime.tool_environment(work), **isolation.OFFLINE}
    sentinels = (*passwords, *digests)
    cms.require_private(
        sentinels,
        b"\0".join(os.fsencode(arg) for arg in args),
        b"\0".join(os.fsencode(key) + b"=" + os.fsencode(value) for key, value in env.items()),
    )
    maximum = writer.MAX_RESPONSE if node else 2 * writer.MAX_FIXTURE
    result = pipe_result(args, data, fds, work, env, maximum)
    cms.require_private(sentinels, result.stderr)
    cms.require_private(passwords if result_output else sentinels, result.stdout)
    return result


def test_private_runner(cms, work):
    password = b"disposable-receipt-channel-control"
    digest = hashlib.sha256(b"receipt diagnostic control").digest()
    run = partial(
        private_runner, cms, work, passwords=(password,), digests=cms.digest_sentinels(digest),
    )
    echo = [
        sys.executable, "-I", "-c",
        "import sys; getattr(sys, sys.argv[1]).buffer.write(sys.stdin.buffer.read()); "
        "raise SystemExit(int(sys.argv[2]))",
    ]

    def reject(args, data, failure, diagnostic, **options):
        try:
            run(args, data, **options)
        except failure as error:
            require(str(error) == diagnostic, "Unexpected private CMS runner diagnostic.")
        else:
            raise isolation.ControlFailure("Private CMS receipt runner accepted an invalid probe.")

    result = run([*echo, "stdout", "0"], digest, result_output=True)
    require(
        (result.returncode, result.stdout, result.stderr) == (0, digest, b""),
        "Private CMS receipt runner lost an allowed result.",
    )
    diagnostic = b"Expected synthetic diagnostic."
    result = run([*echo, "stderr", "7"], diagnostic)
    require(
        (result.returncode, result.stdout, result.stderr) == (7, b"", diagnostic),
        "Private CMS receipt runner lost a clean failure result.",
    )

    sentinel_failure = (cms.QualificationFailure, cms.PRIVATE_CHANNEL_FAILURE)
    with patch.object(isolation.subprocess, "Popen") as spawn:
        reject([*echo, "stdout", "0", password], None, *sentinel_failure)
        with patch.object(runtime, "tool_environment", return_value={"CONTROL": password}):
            reject([*echo, "stdout", "0"], None, *sentinel_failure)
        require(not spawn.called, "Private CMS receipt runner skipped channel preflight.")
    reject([*echo, "stderr", "7"], digest, *sentinel_failure, result_output=True)
    reject([*echo, "stdout", "0"], digest.hex().encode("ascii"), *sentinel_failure)
    reject([*echo, "stdout", "0"], password, *sentinel_failure, result_output=True)

    limit = 4096
    spawn = subprocess.Popen
    for fd, size, seconds in ((1, 0, 1), (1, limit + 1, 10), (2, limit + 1, 10)):
        children = []

        def capture(*args, **kwargs):
            child = spawn(*args, **kwargs)
            children.append(child)
            return child

        # The probe eventually exits cleanly, so losing a limit cannot pass by
        # reaching a different limit or waiting indefinitely for the child.
        command = [
            sys.executable, "-I", "-c",
            "import os, sys, time; sys.stdin.buffer.read(); "
            "os.write(int(sys.argv[1]), b'x' * int(sys.argv[2])); time.sleep(3)",
            str(fd), str(size),
        ]
        with patch.object(sys.modules[__name__], "PRIVATE_SECONDS", seconds), \
             patch.object(sys.modules[__name__], "MAX_DIAGNOSTICS", limit), \
             patch.object(writer, "MAX_RESPONSE", limit), \
             patch.object(isolation.subprocess, "Popen", side_effect=capture):
            reject(
                command, b"synthetic input", isolation.ControlFailure, PRIVATE_FAILURE, node=True,
            )
        require(
            len(children) == 1 and children[0].returncode == -signal.SIGKILL
            and all(stream.closed for stream in (
                children[0].stdin, children[0].stdout, children[0].stderr,
            )),
            "Private CMS receipt runner did not terminate and reap its child or close its pipes.",
        )


def test_writer_pipe(work):
    stalled_seconds = 0.5
    overflow_seconds = 10
    limit = 4096
    setup = "import os, signal, time; os.write(2, b'fictional-writer-diagnostic-control'); "
    stalled = [sys.executable, "-I", "-c", setup + "signal.pause()"]
    oversized = [
        sys.executable, "-I", "-c",
        setup + "os.write(1, b'x' * 4097); time.sleep(2)",
    ]
    # The oversized writer can finish on its own inside the reader deadline.
    # A reader that only waits for a timeout would accept this response.
    try:
        natural_exit = subprocess.run(
            oversized, cwd=work, env=runtime.tool_environment(work),
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            timeout=overflow_seconds,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise isolation.ControlFailure("Oversized writer control did not exit cleanly.") from None
    require(natural_exit.returncode == 0, "Oversized writer control did not exit cleanly.")

    spawn = subprocess.Popen
    for command, seconds, overflow in (
        (stalled, stalled_seconds, False),
        (oversized, overflow_seconds, True),
    ):
        children = []

        def capture(*args, **kwargs):
            child = spawn(*args, **kwargs)
            children.append(child)
            return child

        started = time.monotonic()
        with patch.object(writer, "WRITER_SECONDS", seconds), \
             patch.object(writer, "MAX_RESPONSE", limit), \
             patch.object(writer.subprocess, "Popen", side_effect=capture):
            try:
                writer._read_private_response(command, work)
            except runtime.QualificationFailure as error:
                require(str(error) == writer.WRITER_FAILURE, "Unsafe writer failure diagnostic.")
            else:
                raise isolation.ControlFailure("Writer pipe accepted a stalled or oversized response.")
        elapsed = time.monotonic() - started
        if overflow:
            require(elapsed < seconds, "Writer pipe did not reject overflow before its deadline.")
        else:
            require(elapsed >= seconds, "Writer pipe did not wait for the stalled writer deadline.")
        require(
            len(children) == 1 and children[0].returncode == -signal.SIGKILL
            and children[0].stdout.closed,
            "Writer pipe did not terminate and reap its child or close its pipe.",
        )


def compile_issuer(prefix, work, run):
    build_env = {**isolation.BUILD_ENV, **runtime.tool_environment(work)}
    qualified = pipe_result(
        ["/bin/bash", DIRECTORY / "verify-openssl.sh", prefix],
        None, (), work, build_env, MAX_DIAGNOSTICS,
    )
    require(qualified.returncode == 0, "A qualified OpenSSL prefix is required.")
    fixture = work / "cms-receipt-fixture"
    sources = ["bundle-inspection.c", "certificate-policy.c", "cms-qualification.c"]
    result = pipe_result([
        "/usr/bin/gcc", "-std=c11", "-Wall", "-Wextra", "-Werror",
        "-I", prefix / "include", "-I", isolation.NATIVE,
        *(isolation.NATIVE / source for source in sources),
        DIRECTORY / "cms-receipt-fixture.c", prefix / "lib" / "libcrypto.a",
        "-Wl,--wrap=time", "-pthread", "-ldl", "-o", fixture,
    ], None, (), work, build_env, MAX_DIAGNOSTICS)
    require(result.returncode == 0, "CMS receipt fixture could not be built.")
    linked = run(["/usr/bin/readelf", "-dW", fixture])
    require(
        linked.returncode == 0 and not re.search(rb"\(NEEDED\).*lib(?:crypto|ssl)\.so", linked.stdout),
        "CMS receipt fixture depends on an unqualified shared library.",
    )
    return fixture


def issue(cms, fixture, digest, run, second_digest=None):
    password = secrets.token_hex(32).encode("ascii")
    command = [fixture]
    input_digests = digest
    if second_digest is not None:
        command.append("standard")
        input_digests += second_digest
    generated = run(
        command, input_digests + password,
        result_output=True, passwords=(password, password.upper()),
    )
    require(
        generated.returncode == 0 and not generated.stderr,
        "Synthetic CMS receipt issuance failed.",
    )

    # The fixture has exited and been reaped. Only public certificates and CMS cross back.
    frames = BytesIO(generated.stdout)
    leaf = cms.read_frame(frames, cms.CAPACITY)
    first = cms.read_frame(frames, cms.CAPACITY)
    second = cms.read_frame(frames, cms.CAPACITY)
    require(not frames.read(1) and first != second, "Expected two distinct detached CMS results.")
    require(cms.PEM_CERTIFICATE.fullmatch(leaf), "Expected one synthetic public leaf.")
    return leaf, first, second


def issue_standard_fixture(fixture):
    """Bridge one exact pair of digest bytes to the disposable native process."""
    try:
        isolation.protect_process()
        request = sys.stdin.buffer.read(65)
        require(
            len(request) == 64 and request[:32] != request[32:],
            "Invalid synthetic standard issuance input.",
        )
        first, second = request[:32], request[32:]
        cms = cms_support()
        run = partial(
            private_runner, cms, Path.cwd(),
            digests=(*cms.digest_sentinels(first), *cms.digest_sentinels(second),
                     b"%PDF-", b"JVBERi0"),
        )
        leaf, first_der, second_der = issue(cms, fixture, first, run, second)
        response = json.dumps({
            "leaf": leaf.decode("ascii"),
            "first": base64.b64encode(first_der).decode("ascii"),
            "second": base64.b64encode(second_der).decode("ascii"),
        }).encode("ascii")
        # The independent verifier receives the public output directly. Node
        # receives a copy for embedding and matching the simulated receipts.
        with os.fdopen(3, "wb") as evidence:
            evidence.write(response)
        sys.stdout.buffer.write(response)
        return 0
    except Exception:
        return 1


def qualify_report_reader(cms, prefix, work, node, run):
    build_env = {**isolation.BUILD_ENV, **runtime.tool_environment(work)}

    def compile_command(args, *, env=None):
        return pipe_result(args, None, (), work, {**build_env, **(env or {})}, MAX_DIAGNOSTICS)

    fixture = cms.compile_report_fixture(prefix, work, invoke=compile_command)
    password = secrets.token_hex(32).encode("ascii")
    passwords = (password, password.upper())
    native = partial(run, passwords=passwords)
    failed = native([fixture], password[:-1])
    require(
        (failed.returncode, failed.stdout, failed.stderr) == (1, b"", b""),
        "Native report fixture released output after failure.",
    )
    generated = native([fixture], password)
    require(generated.returncode == 0 and not generated.stderr, "Native report fixtures failed.")

    # The managed native process has exited and its pipes are closed. Independently
    # verify the bounded frames before passing only reports and public evidence to Node.
    sentinels = set()
    cases = cms.verify_reports(
        native, prefix / "bin" / "openssl", BytesIO(generated.stdout), sentinels=sentinels,
    )
    request = json.dumps(cases).encode("ascii")
    require(len(request) <= MAX_REPORT_REQUEST, "Qualification report request exceeded its limit.")
    command = [node, "--max-old-space-size=128", DIRECTORY / "qualification-report-reader-fixture.mjs"]
    read = partial(run, passwords=passwords, digests=tuple(sentinels), node=True)
    padded_request = request.ljust(MAX_REPORT_REQUEST, b" ")
    result = read(command, padded_request)
    require(
        (result.returncode, result.stdout, result.stderr) == (0, b"passed", b""),
        "Qualification report reader interoperability failed.",
    )
    for invalid in (b"{}", padded_request + b" "):
        result = read(command, invalid)
        require(
            (result.returncode, result.stdout, result.stderr) == (1, b"", REPORT_READER_FAILURE),
            "Qualification report reader emitted an unexpected failure result.",
        )


def pdf_bytes(value):
    pdf = base64.b64decode(value, validate=True)
    require(TOKEN_BYTES < len(pdf) <= writer.MAX_FIXTURE, "Invalid synthetic PDF size.")
    return pdf


def covered_bytes(pdf, coverage):
    beginning, first, second, rest = coverage["byteRange"]
    require(
        beginning == 0 and first > 0 and second - first == TOKEN_BYTES
        and rest > 0 and second + rest == len(pdf)
        and coverage["reservation"] == {"start": first, "end": second},
        "Synthetic PDF did not cover the complete file outside its token.",
    )
    covered = pdf[:first] + pdf[second:]
    digest = hashlib.sha256(covered).hexdigest()
    require(digest == coverage["coveredSha256"], "Covered-byte SHA-256 disagreed.")
    return covered


def verify_issued(cms, cli, run, reader, work, record, original, blank, leaf, der, offset):
    pdf = pdf_bytes(record["pdf"])
    coverage = record["coverage"]
    require(check_coverage(reader, work, pdf, coverage, kind="filled"),
            "Independent reader rejected a real sealed PDF.")
    require(coverage["byteRange"] == blank["byteRange"], "Issuance changed the frozen ranges.")
    content = covered_bytes(pdf, coverage)
    require(content == original, "Issuance changed the frozen covered bytes.")

    span = coverage["reservation"]
    token = pdf[span["start"]:span["end"]]
    canonical = b"<" + der.hex().upper().encode("ascii")
    canonical = canonical.ljust(TOKEN_BYTES - 1, b"0") + b">"
    require(
        token == canonical and hashlib.sha256(token).hexdigest() == coverage["tokenSha256"]
        and hashlib.sha256(pdf).hexdigest() == coverage["fileSha256"],
        "Reopened PDF did not contain the exact issued token or file digest.",
    )
    # Verify the DER taken from the actual file over that file's actual ranges.
    extracted = bytes.fromhex(token[1:1 + len(der) * 2].decode("ascii"))
    cms.verify_case(run, cli, content, extracted, leaf, leaf, 1)

    printed = run([cli, "cms", "-cmsout", "-inform", "DER", "-print"],
                  extracted, result_output=True)
    times = re.findall(
        rb"signingTime \(1\.2\.840\.113549\.1\.9\.5\)\s+set:\s+UTCTIME:([^\r\n]+)",
        printed.stdout,
    )
    expected = datetime.fromtimestamp(int(cms.CHECK_TIME) + offset, timezone.utc)
    # ASN1_TIME_print uses an English month, a two-column day and GMT.
    rendered = f"{expected:%b} {expected.day:2d} {expected:%H:%M:%S %Y} GMT"
    require(
        printed.returncode == 0 and times == [rendered.encode("ascii")],
        "CMS signing time did not match the synthetic fixture clock.",
    )

    with cms.memory_file(content) as data:
        untrusted = run([
            cli, "cms", "-verify", "-binary", "-inform", "DER", "-purpose", "any",
            "-attime", cms.CHECK_TIME, *cms.NO_DEFAULT_TRUST, "-out", "/dev/null",
            "-content", cms.fd_path(data),
        ], extracted, (data.fileno(),))
    require(
        untrusted.returncode != 0 and b"self-signed certificate" in untrusted.stderr,
        "Offline trust control did not reject the unanchored leaf.",
    )
    return pdf, coverage


def verify_changed_coverage(cms, cli, run, reader, work, changed_record, coverage, leaf, der):
    changed = pdf_bytes(changed_record["pdf"])
    require(check_coverage(reader, work, changed, changed_record["coverage"], kind="filled"),
            "Changed coverage did not provide a structurally valid control.")
    require(not check_coverage(reader, work, changed, coverage, kind="filled"),
            "Independent reader accepted modified covered bytes against the original evidence.")
    content = covered_bytes(changed, changed_record["coverage"])
    with cms.memory_file(content) as data, cms.memory_file(leaf) as pin:
        verified = run([
            cli, "cms", "-verify", "-binary", "-inform", "DER", "-noverify", "-nointern",
            *cms.NO_DEFAULT_TRUST, "-certfile", cms.fd_path(pin), "-out", "/dev/null",
            "-content", cms.fd_path(data),
        ], der, (data.fileno(), pin.fileno()))
    require(verified.returncode != 0, "Detached CMS accepted actual modified PDF coverage.")


def verify_tampering(cms, cli, run, reader, work, records, original, coverage, leaf, der):
    verify_changed_coverage(cms, cli, run, reader, work, records["changed"], coverage, leaf, der)
    for name in ("padding", "spelling", "appended"):
        require(
            not check_coverage(reader, work, pdf_bytes(records[name]), coverage, kind="filled"),
            "Independent reader accepted an altered reservation or appended revision.",
        )
    require(pdf_bytes(records["appended"]).startswith(original), "Appended control changed the original.")

    whitespace = pdf_bytes(records["whitespace"])
    start, end = coverage["reservation"]["start"], coverage["reservation"]["end"]
    token = whitespace[start:end]
    require(
        whitespace[:start] == original[:start] and whitespace[end:] == original[end:],
        "Whitespace control changed the covered bytes.",
    )
    # PDF hex decoding ignores the space and pads the final half byte with zero.
    digits = token[1:-1].replace(b" ", b"")
    digits += b"0" * (len(digits) % 2)
    require(
        token[:1] == b"<" and token[-1:] == b">" and token.count(b" ") == 1
        and bytes.fromhex(digits.decode("ascii")) == der.ljust((TOKEN_BYTES - 2) // 2, b"\0"),
        "Whitespace control changed the decoded CMS or its zero padding.",
    )
    # The unchanged DER and ranges have already passed detached CMS verification.
    # Supply the altered hashes so the reader must reject the token spelling.
    whitespace_coverage = {
        **coverage,
        "tokenSha256": hashlib.sha256(token).hexdigest(),
        "fileSha256": hashlib.sha256(whitespace).hexdigest(),
    }
    require(
        not check_coverage(reader, work, whitespace, whitespace_coverage, kind="filled"),
        "Independent reader accepted whitespace in the issued reservation.",
    )


def qualify_standard_exports(cms, cli, reader, work, fixture, run, node_fixture, profile=None):
    prefix = f"{profile}-" if profile else ""
    with cms.memory_file() as evidence:
        metadata = (sys.executable, fixture, str(evidence.fileno()))
        result = json.loads(node_fixture(f"{prefix}standard", extra=metadata, fds=(evidence.fileno(),)))
        evidence.seek(0)
        public = evidence.read(writer.MAX_FIXTURE + 1)
    require(0 < len(public) <= writer.MAX_FIXTURE, "Invalid synthetic public issuance evidence.")
    issuance = json.loads(public)
    leaf = issuance["leaf"].encode("ascii")
    require(cms.PEM_CERTIFICATE.fullmatch(leaf), "Expected one synthetic standard leaf.")
    leaf_pin = hashlib.sha256(ssl.PEM_cert_to_DER_cert(leaf.decode("ascii"))).hexdigest()
    require(leaf_pin == result["leafFingerprintSha256"], "Standard export leaf pin disagreed.")
    require(len(result["slots"]) == 2, "Incomplete synthetic standard export set.")

    slots = result["slots"]
    digests = []
    for record in slots:
        blank = record["candidate"]["coverage"]
        pdf = pdf_bytes(record["candidate"]["pdf"])
        content = covered_bytes(pdf, blank)
        digests.extend(cms.digest_sentinels(hashlib.sha256(content).digest()))
    protected = partial(run, digests=(*digests, b"%PDF-", b"JVBERi0"))
    observations = []
    for index, (record, name) in enumerate(zip(slots, ("first", "second"))):
        blank = record["candidate"]["coverage"]
        pdf = pdf_bytes(record["candidate"]["pdf"])
        require(check_coverage(reader, work, pdf, blank, kind="candidate"),
                "Independent reader rejected a checked standard candidate.")
        content = covered_bytes(pdf, blank)
        der = base64.b64decode(issuance[name], validate=True)
        require(0 < len(der) <= cms.CAPACITY, "Invalid synthetic standard CMS size.")
        final_pdf, coverage = verify_issued(
            cms, cli, protected, reader, work, record["recovered"], content, blank, leaf, der, index,
        )
        span = coverage["reservation"]
        observations.append({
            "byteRange": coverage["byteRange"],
            "coveredSha256": hashlib.sha256(content).hexdigest(),
            "tokenSha256": hashlib.sha256(final_pdf[span["start"]:span["end"]]).hexdigest(),
            "fileSha256": hashlib.sha256(final_pdf).hexdigest(),
            "cmsSha256": hashlib.sha256(der).hexdigest(),
            "leafFingerprintSha256": leaf_pin,
        })
        verify_changed_coverage(
            cms, cli, protected, reader, work, record["changed"], coverage, leaf, der,
        )
        other = slots[1 - index]["recovered"]["coverage"]
        crossed = {
            **coverage,
            **{field: other[field] for field in ("coveredSha256", "tokenSha256", "fileSha256")},
        }
        exported = pdf_bytes(record["recovered"]["pdf"])
        require(not check_coverage(reader, work, exported, crossed, kind="filled"),
                "Independent reader accepted digests from another standard slot.")


    # Pass only native-verified measurements, indexed by the exact final file hash.
    # The assembler must match the final bytes and the independently reopened bytes
    # to these same observations before making its protected result available.
    evidence = {**issuance, "observations": observations}
    standard_faults = (
        ["incomplete", "order", "receipt", "token"],
        ["leaf", "version", "frame", "artifact-version"],
        ["candidate-artifact-accessor", "candidate-frame-accessor"],
        ["reopen-artifact-accessor", "reopen-frame-accessor"],
        ["stale", "late", "second-slot"],
        ["key", "revoked-reader", "inconsistent-records"],
        ["committed-operation", "committed-receipt"],
        ["changed-input", "cancelled-authentication"],
        ["cancelled-before-authentication", "cancelled-admission"],
        ["revoked-handoff", "expired-handoff"],
    )
    grant_faults = (
        ["origin", "incomplete", "instrument", "key"],
        ["certificate", "receipt", "party-authority"],
        ["stale-approval", "stale-session", "changed-session", "cancelled-approval"],
        ["reused-send-evidence", "committed-approval", "committed-receipt"],
        ["revoked-handoff", "expired-handoff"],
    )
    for faults in grant_faults if profile else standard_faults:
        result = node_fixture(f"{prefix}assembly", {"evidence": evidence, "faults": faults}, invoke=protected)
        phases = {b"documents", b"certificate", b"manifest", b"candidates",
                  b"release", b"slot", b"layout", b"cms", b"result"}
        stage = result.decode("ascii") if result in phases else "unknown"
        require(result == b"passed", f"Authorized {profile or 'standard'} assembly failed during {stage}.")


def qualify(cms, prefix, javac, jre, jars, work):
    with fixture_phase("process isolation controls"):
        setup = isolation.load_setup()
        cms.test_collector_controls(setup)
        cms.test_private_channels()
        test_private_runner(cms, work)
        test_writer_pipe(work)
    node = runtime.require_tool("Node 24.23.0", "node")
    reader = compile_reader(javac, jre, jars, work)
    run = partial(private_runner, cms, work)

    def node_fixture(action, data=None, *, extra=(), fds=(), invoke=run):
        request = json.dumps(data).encode("ascii") if data is not None else None
        result = invoke(
            [node, "--max-old-space-size=128", DIRECTORY / "cms-receipt-fixtures.mjs", action, *extra],
            request, fds, result_output=True, node=True,
        )
        require(result.returncode == 0 and not result.stderr,
                f"Node CMS receipt fixture failed: {action}.")
        return result.stdout

    with fixture_phase("candidate authoring"):
        candidate = json.loads(node_fixture("candidate"))
        blank = candidate["coverage"]
        pdf = pdf_bytes(candidate["pdf"])
        require(check_coverage(reader, work, pdf, blank, kind="candidate"),
                "Independent reader rejected the frozen PDF candidate.")
        content = covered_bytes(pdf, blank)
        digest = hashlib.sha256(content).digest()
        protected = partial(run, digests=(*cms.digest_sentinels(digest), b"%PDF-", b"JVBERi0"))
    with fixture_phase("private issuance"):
        fixture = compile_issuer(prefix, work, protected)
        leaf, first, second = issue(cms, fixture, digest, protected)
    cli = prefix / "bin" / "openssl"

    def b64(data):
        return base64.b64encode(data).decode("ascii")

    seals = {"first": b64(first), "second": b64(second)}
    with fixture_phase("independent layout and CMS verification"):
        records = json.loads(node_fixture(
            "embed", {"candidate": candidate["pdf"], **seals}, invoke=protected,
        ))
        original, coverage = verify_issued(
            cms, cli, protected, reader, work, records["original"], content, blank, leaf, first, 0,
        )
        _, alternate = verify_issued(
            cms, cli, protected, reader, work, records["replacement"], content, blank, leaf, second, 1,
        )
        require(
            coverage["tokenSha256"] != alternate["tokenSha256"]
            and coverage["fileSha256"] != alternate["fileSha256"],
            "Distinct CMS results did not produce distinct exact tokens and files.",
        )
        verify_tampering(cms, cli, protected, reader, work, records, original, coverage, leaf, first)
    with fixture_phase("sealed receipt retrieval"):
        leaf_pin = hashlib.sha256(ssl.PEM_cert_to_DER_cert(leaf.decode("ascii"))).hexdigest()
        result = node_fixture("receipt", {
            **seals,
            "original": records["original"]["pdf"],
            "replacement": records["replacement"]["pdf"],
            "leaf": leaf_pin,
            "covered": digest.hex(),
        }, invoke=protected)
        require(result == b"passed", "Exact sealed receipt checks did not complete.")
    with fixture_phase("checked standard export set"):
        qualify_standard_exports(cms, cli, reader, work, fixture, run, node_fixture)
        for profile in ("posted", "pending"):
            qualify_standard_exports(cms, cli, reader, work, fixture, run, node_fixture, profile)

    with fixture_phase("qualification report reader interoperability"):
        qualify_report_reader(cms, prefix, work, node, run)


def main():
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("openssl", type=Path)
    parser.add_argument("--javac", default="javac")
    parser.add_argument("--work-parent", type=Path, default=Path("/tmp"))
    options = parser.parse_args()

    cms = cms_support()

    def exercise():
        try:
            prefix = options.openssl.resolve(strict=True)
            with fixture_phase("pinned runtime setup"):
                runtime.qualify(options.work_parent, options.javac, partial(qualify, cms, prefix))
        except runtime.QualificationFailure as error:
            raise isolation.ControlFailure(str(error)) from None

    return isolation.run_suite(
        exercise,
        passed=("Real detached CMS, independent PDF coverage, exact sealed receipts, "
                "checked standard and grant exports, authorized assembly and report reader interoperability passed."),
        failed="CMS receipt qualification could not complete.",
    )


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--issue-standard-fixture":
        sys.exit(issue_standard_fixture(sys.argv[2]))
    sys.exit(main())
