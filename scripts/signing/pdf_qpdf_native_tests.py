"""Regression controls for native qpdf staging and disposable runtime cleanup."""

import io
import json
from pathlib import Path
import signal
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import call, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_qualification import QualificationFailure
from pdf_qpdf_native_qualification import (
    APPIMAGE_MEMBERS, APPIMAGE_MOUNTS, QPDF_LINK, QPDF_TARGET, docker_check, read_appimage_members,
)
import pdf_qpdf_native_qualification as native
import pdf_qpdf_native_sandbox as runtime


IMAGE_ID = "sha256:" + "a" * 64
CONTAINER_ID = "b" * 64


class Clock:
    now = 0

    def monotonic(self):
        return self.now

    def time(self):
        return 100 + self.now

    def sleep(self, seconds):
        self.now += seconds


def header_block(status, headers):
    if not status:
        return b""
    fields = b"".join(
        f"{name}: {value}\r\n".encode() for name, values in headers.items() for value in values
    )
    return f"HTTP/1.1 {status:03d} Synthetic\r\n".encode() + fields + b"\r\n"


def curl_output(block, status, length, start="0.001000"):
    return block + f"\n{status:03d} {length} {start}\n".encode()


class ReleaseRecordTests(unittest.TestCase):
    def setUp(self):
        self.work = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.clock = Clock()
        self.attempts = []
        self.reply = []
        self.enterContext(patch.object(native, "time", self.clock))
        self.enterContext(patch.object(native, "record_attempt", side_effect=self.transfer))
        self.enterContext(patch.object(native, "require_bounded_curl"))

    def transfer(self, work, output, limit, deadline):
        self.assertEqual(work, self.work)
        self.assertEqual(deadline, native.RECORD_SECONDS)
        self.assertTrue(all(not previous[0].exists() for previous in self.attempts))
        self.attempts.append((output, limit, self.clock.now))
        reply = self.reply.pop(0)
        if isinstance(reply, Exception):
            raise reply
        code, status, body, headers, elapsed = reply
        if body:
            output.write_bytes(body)
        self.clock.sleep(elapsed)
        start = "0.001000" if status else "0.000000"
        return code, curl_output(header_block(status, headers), status, len(body), start)

    def denied(self, message):
        with self.assertRaises(QualificationFailure) as failure:
            native.download_release_record(self.work)
        self.assertEqual(str(failure.exception), message)
        self.assertEqual(list(self.work.iterdir()), [])

    def test_recovers_a_connection_failure_and_discards_a_partial_body(self):
        complete = b'{"synthetic":true}'
        self.reply = [
            (7, 0, b"", {}, 0),
            (18, 200, b"partial", {"content-length": [str(len(complete))]}, 0),
            (0, 200, complete, {"content-length": [str(len(complete))]}, 0),
        ]
        self.assertEqual(native.download_release_record(self.work), complete)
        self.assertEqual([attempt[2] for attempt in self.attempts], [0, 1, 3])
        self.assertEqual(list(self.work.iterdir()), [])

    def test_retry_count_is_bounded(self):
        self.reply = [(28, 0, b"", {}, 0)] * 4
        self.denied(native.RECORD_EXHAUSTED)
        self.assertEqual(len(self.attempts), 3)
        self.assertEqual(len(self.reply), 1)

    def test_attempt_cannot_succeed_at_the_shared_deadline(self):
        self.reply = [
            (28, 0, b"", {}, 8),
            (28, 200, b"partial", {}, 8),
            (0, 200, b"too late", {}, 3),
        ]
        self.denied(native.RECORD_DEADLINE)
        self.assertEqual([attempt[2] for attempt in self.attempts], [0, 9, 19])

    def test_body_budget_charges_discarded_attempts_and_shrinks_the_next_cap(self):
        self.reply = [
            (28, 200, b"x" * native.MIB, {}, 0),
            (28, 200, b"x" * (native.MIB // 2), {}, 0),
            (28, 200, b"x" * (native.MIB // 2), {}, 0),
        ]
        self.denied(native.RECORD_SIZE)
        self.assertEqual([attempt[1] for attempt in self.attempts], [native.MIB, native.MIB, native.MIB // 2])

    def test_server_retry_windows_override_backoff(self):
        self.reply = [
            (22, 503, b"", {"content-length": ["12"], "retry-after": ["5"]}, 0),
            (22, 403, b"", {
                "retry-after": ["Thu, 01 Jan 1970 00:01:49 GMT"],
                "x-ratelimit-remaining": ["0"],
                "x-ratelimit-reset": ["111"],
            }, 0),
            (0, 200, b"complete", {}, 0),
        ]
        self.assertEqual(native.download_release_record(self.work), b"complete")
        self.assertEqual([attempt[2] for attempt in self.attempts], [0, 5, 11])

    def test_chunked_framing_is_accepted_for_retryable_and_successful_responses(self):
        self.reply = [
            (22, 503, b"", {"transfer-encoding": ["chunked"]}, 0),
            (0, 200, b"complete", {"transfer-encoding": ["Chunked"]}, 0),
        ]
        self.assertEqual(native.download_release_record(self.work), b"complete")
        self.assertEqual([attempt[2] for attempt in self.attempts], [0, 1])
        self.assertEqual(list(self.work.iterdir()), [])

    def test_no_attempt_when_server_window_outlasts_deadline(self):
        for status, headers in (
            (503, {"retry-after": ["22"]}),
            (429, {}),
            (403, {"x-ratelimit-remaining": ["0"], "x-ratelimit-reset": ["130"]}),
        ):
            with self.subTest(status=status):
                self.attempts.clear()
                self.reply = [(22, status, b"", headers, 0)]
                self.denied(native.RECORD_RETRY_WINDOW)
                self.assertEqual(len(self.attempts), 1)
                self.assertEqual(self.clock.now, 0)

    def test_cancellation_during_backoff_does_not_start_another_attempt(self):
        self.reply = [(28, 200, b"partial", {}, 0)]
        with patch.object(self.clock, "sleep", side_effect=[None, QualificationFailure("Synthetic cancellation.")]):
            self.denied("Synthetic cancellation.")
        self.assertEqual(len(self.attempts), 1)

    def test_rejects_permanent_or_incompatible_outcomes_and_local_failures(self):
        for reply, expected in (
            ((22, 403, b"", {}, 0), native.RECORD_REJECTED),
            ((22, 404, b"", {}, 0), native.RECORD_REJECTED),
            ((0, 302, b"", {"location": ["synthetic"]}, 0), native.RECORD_REJECTED),
            ((60, 0, b"", {}, 0), native.RECORD_REJECTED),
            ((56, 200, b"ambiguous", {}, 0), native.RECORD_REJECTED),
            ((7, 200, b"", {}, 0), native.RECORD_REJECTED),
            ((63, 200, b"", {}, 0), native.RECORD_SIZE),
            ((18, 200, b"partial", {"content-length": [str(native.MIB + 1)]}, 0), native.RECORD_SIZE),
            ((22, 503, b"", {"content-length": [str(native.MIB + 1)]}, 0), native.RECORD_SIZE),
            ((23, 200, b"", {}, 0), native.RECORD_LOCAL),
            (OSError("private synthetic detail"), native.RECORD_LOCAL),
        ):
            with self.subTest(reply=reply):
                self.attempts.clear()
                self.reply = [reply]
                self.denied(expected)
                self.assertEqual(len(self.attempts), 1)

    def test_rejects_malformed_transfer_and_retry_headers(self):
        for reply in (
            (22, 503, b"", {"content-length": ["12", "24"]}, 0),
            (22, 503, b"", {"content-length": ["12, 24"]}, 0),
            (22, 429, b"", {"content-length": ["-1"], "retry-after": ["1"]}, 0),
            (22, 503, b"", {"retry-after": ["1", "2"]}, 0),
            (22, 429, b"", {"retry-after": ["invalid synthetic date"]}, 0),
            (22, 403, b"", {"x-ratelimit-remaining": ["0"]}, 0),
            (0, 200, b"short", {"content-length": ["10"]}, 0),
            (18, 200, b"partial", {"content-length": ["1"]}, 0),
        ):
            with self.subTest(reply=reply):
                self.attempts.clear()
                self.reply = [reply]
                self.denied(native.RECORD_TRANSFER)
                self.assertEqual(len(self.attempts), 1)

    def test_rejects_conflicting_framing_before_accepting_or_retrying(self):
        for code, status, body in (
            (0, 200, b"complete"),
            (18, 200, b"partial"),
            (22, 503, b""),
            (22, 404, b""),
            (0, 302, b""),
        ):
            with self.subTest(code=code, status=status):
                self.attempts.clear()
                headers = {
                    "content-length": ["8"], "transfer-encoding": ["chunked"], "retry-after": ["5"],
                }
                self.reply = [(code, status, body, headers, 0), (0, 200, b"unused", {}, 0)]
                self.denied(native.RECORD_TRANSFER)
                self.assertEqual(len(self.attempts), 1)
                self.assertEqual(len(self.reply), 1)
                self.assertEqual(self.clock.now, 0)

    def test_rejects_unsupported_or_malformed_framing(self):
        for headers in (
            {"transfer-encoding": [""]},
            {"transfer-encoding": ["gzip"]},
            {"transfer-encoding": ["gzip, chunked"]},
            {"transfer-encoding": ["chunked", "chunked"]},
            {"transfer-encoding": ["chunked; parameter=value"]},
            {"transfer-encoding": ["chun\u212aed"]},
            {"transfer-encoding ": ["chunked"], "content-length": ["8"]},
        ):
            for code, status, body in ((22, 503, b""), (0, 200, b"complete")):
                with self.subTest(headers=headers, status=status):
                    self.attempts.clear()
                    self.reply = [(code, status, body, headers, 0), (0, 200, b"unused", {}, 0)]
                    self.denied(native.RECORD_TRANSFER)
                    self.assertEqual(len(self.attempts), 1)
                    self.assertEqual(self.clock.now, 0)

    def test_rejects_framing_that_conflicts_with_bodyless_status(self):
        for status, body, headers in (
            (101, b"", {"content-length": ["0"]}),
            (204, b"", {"transfer-encoding": ["chunked"]}),
            (204, b"unexpected", {}),
            (304, b"unexpected", {"content-length": ["10"]}),
        ):
            with self.subTest(status=status, headers=headers):
                self.attempts.clear()
                self.reply = [(0, status, body, headers, 0)]
                self.denied(native.RECORD_TRANSFER)
                self.assertEqual(len(self.attempts), 1)

    def record_fixture(self, architecture):
        assets = []
        for name, (size, digest) in (
            ("qpdf-12.4.4.tar.gz", native.TARBALL),
            (f"qpdf-12.4.4-bin-linux-{architecture}.zip", native.QPDF_CLI[architecture]),
            (f"qpdf-12.4.4-{architecture}.AppImage", native.QPDF_APPIMAGE[architecture]),
        ):
            assets.append({
                "name": name, "size": size, "digest": f"sha256:{digest}",
                "browser_download_url": f"{native.RELEASE}/{name}",
            })
        return {"tag_name": "v12.4.4", "draft": False, "prerelease": False, "assets": assets}

    def test_all_pinned_assets_are_fetched_after_successful_metadata_retry(self):
        for architecture in native.QPDF_CLI:
            with self.subTest(architecture=architecture), patch.object(native, "fetch") as fetch:
                self.attempts.clear()
                self.clock.now = 0
                record = self.record_fixture(architecture)
                self.reply = [(22, 502, b"", {}, 0), (0, 200, json.dumps(record).encode(), {}, 0)]
                outputs = [self.work / asset["name"] for asset in record["assets"]]
                self.assertEqual(native.verified_release(self.work, architecture), tuple(outputs))
                self.assertEqual(fetch.call_args_list, [
                    call(asset["browser_download_url"], output, asset["size"], asset["digest"][7:], release=True)
                    for output, asset in zip(outputs, record["assets"], strict=True)
                ])
                self.assertEqual(len(self.attempts), 2)

    def test_invalid_successful_metadata_and_late_pin_mismatch_are_terminal(self):
        architecture = "x86_64"
        record = self.record_fixture(architecture)
        record["assets"][-1]["digest"] = "synthetic incorrect digest"
        for body, expected in (
            (b'{"synthetic":', native.RECORD_INVALID),
            (b'{"duplicate":1,"duplicate":2}', native.RECORD_INVALID),
            (b'{"tag_name":"v12.4.4","draft":0,"prerelease":false}', "Unexpected official qpdf release identity."),
            (json.dumps(record).encode(), "Pinned qpdf assets did not match the official release record."),
        ):
            with self.subTest(body=body), patch.object(native, "fetch") as fetch:
                self.attempts.clear()
                self.clock.now = 0
                self.reply = [(28, 0, b"", {}, 0), (0, 200, body, {}, 0)]
                with self.assertRaises(QualificationFailure) as failure:
                    native.verified_release(self.work, architecture)
                self.assertEqual(str(failure.exception), expected)
                self.assertEqual(len(self.attempts), 2)
                self.assertEqual(list(self.work.iterdir()), [])
                fetch.assert_not_called()


class ReleaseRecordProcessTests(unittest.TestCase):
    def setUp(self):
        self.work = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.tool = self.work / "synthetic-curl"
        self.tool.touch(mode=0o700)
        self.commands = []
        self.children = []
        self.replies = []
        self.clock = Clock()
        popen = subprocess.Popen

        def launch(command, **kwargs):
            self.commands.append(command)
            code, metadata, body = self.replies.pop(0)
            self.tool.write_text(
                f"#!{sys.executable}\n"
                "from pathlib import Path\n"
                "import sys\n"
                f"Path(sys.argv[sys.argv.index('--output') + 1]).write_bytes({body!r})\n"
                f"sys.stdout.buffer.write({metadata!r})\n"
                f"raise SystemExit({code})\n",
                encoding="utf-8",
            )
            child = popen(command, **kwargs)
            self.children.append(child)
            return child

        self.enterContext(patch.object(native, "CURL", str(self.tool)))
        self.enterContext(patch.object(native.subprocess, "Popen", side_effect=launch))
        self.enterContext(patch.object(native, "time", self.clock))

    def assert_denied(self, message):
        with self.assertRaises(QualificationFailure) as failure:
            native.download_release_record(self.work)
        self.assertEqual(str(failure.exception), message)
        self.assertEqual(len(self.commands), 1)
        self.assertEqual(self.clock.now, 0)
        self.assert_clean()

    def assert_clean(self):
        for child in self.children:
            self.assertIsNotNone(child.poll())
            self.assertTrue(child.stdout.closed)
        self.assertEqual(list(self.work.iterdir()), [self.tool])

    def test_fixed_transport_and_oversize_output_reap_the_child(self):
        self.replies = [(0, b"\0" * (native.RECORD_OUTPUT_LIMIT + 1), b"")]
        self.assert_denied(native.RECORD_OUTPUT)
        command, = self.commands
        self.assertEqual(command[:18], [
            str(self.tool), "-q", "--fail", "--silent", "--http1.1", "--proto", "=https", "--noproxy", "*",
            "--connect-timeout", "5", "--max-time", "8.000", "--max-filesize", str(native.MIB),
            "--dump-header", "-", "--output",
        ])
        self.assertEqual(command[19:], [
            "--write-out", "\n%{response_code} %{size_download} %{time_starttransfer}\n", native.RECORD,
        ])

    def test_rejects_round_three_sequences_before_accepting_or_retrying(self):
        interim = b"HTTP/1.1 103 Early Hints\r\nContent-Length: 8\r\n\r\n"
        for code, status, body in ((0, 200, b"complete"), (22, 503, b"")):
            final = header_block(status, {"Transfer-Encoding": ["chunked"]})
            for block in (interim + final, final.replace(b"HTTP/1.1", b"HTTP/1.0")):
                with self.subTest(status=status, block=block):
                    self.commands.clear()
                    self.replies = [(code, curl_output(block, status, len(body)), body)]
                    self.assert_denied(native.RECORD_TRANSFER)

    def test_rejects_other_incomplete_or_malformed_observations(self):
        final = header_block(503, {"Content-Length": ["0"]})
        for label, metadata in (
            ("informational only", curl_output(header_block(103, {}), 103, 0)),
            ("second final", curl_output(header_block(200, {}) + final, 503, 0)),
            ("missing final blank line", curl_output(final[:-2], 503, 0)),
            ("partial second block", curl_output(final + b"HTTP/1.1", 503, 0)),
            ("bare LF", curl_output(final.replace(b"\r\n", b"\n"), 503, 0)),
            ("folded field", curl_output(final[:-2] + b"\tcontinued\r\n\r\n", 503, 0)),
            ("space before colon", curl_output(final.replace(b"Length:", b"Length :"), 503, 0)),
            ("control in field value", curl_output(final.replace(b": 0", b": \x00"), 503, 0)),
            ("trailers", curl_output(final + b"X-Trailer: synthetic\r\n", 503, 0)),
            ("mismatched status", curl_output(final, 502, 0)),
            ("status without headers", curl_output(b"", 503, 0)),
            ("headers without status", curl_output(final, 0, 0, "0.000000")),
            ("first byte without a complete line", curl_output(b"", 0, 0)),
            ("missing summary terminator", curl_output(final, 503, 0)[:-1]),
        ):
            with self.subTest(label=label):
                self.commands.clear()
                self.replies = [(28 if label == "first byte without a complete line" else 22, metadata, b"")]
                self.assert_denied(native.RECORD_TRANSFER)

    def test_accepts_single_http11_response_after_service_retry(self):
        self.replies = [
            (22, curl_output(header_block(503, {"Retry-After": ["2"], "Content-Length": ["0"]}), 503, 0), b""),
            (0, curl_output(b"HTTP/1.1 200 \r\ncOnTeNt-LeNgTh:\t8 \t\r\n\r\n", 200, 8), b"complete"),
        ]
        self.assertEqual(native.download_release_record(self.work), b"complete")
        self.assertEqual(len(self.commands), 2)
        self.assertEqual(self.clock.now, 2)
        self.assert_clean()


class DockerClientTests(unittest.TestCase):
    def test_private_runtime_error_returns_only_fixed_diagnostic(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(
                QualificationFailure, r"\ASynthetic control failed\. Docker client runtime failed\.\Z",
            ):
                runtime.run(
                    ["/bin/sh", "-c", "printf 'fatal error: private synthetic diagnostic\n' >&2; exit 1"],
                    Path(directory), "Synthetic control failed.", seconds=3,
                )

    def test_client_runs_with_separate_memory_budget_and_clean_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            output = runtime.run(
                ["/bin/sh", "-c", "printf '%s %s ' \"$GOMAXPROCS\" \"$GOMEMLIMIT\"; ulimit -v"],
                Path(directory), "Synthetic control failed.", seconds=3, capture=True,
            )
        self.assertEqual(output, b"2 256MiB " + str(runtime.CLIENT_ADDRESS_SPACE // 1024).encode() + b"\n")


class ProbeDiagnosticTests(unittest.TestCase):
    def test_preserves_fixed_labels_and_denies_other_diagnostics(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            sandbox = runtime.Sandbox(work)
            output = work / "runtime.log"
            with patch.object(sandbox, "execute", return_value=1):
                for label in (
                    b"original resource agreement",
                    b"payload pipeline controls",
                    b"ordered content limits",
                    b"ordered content raw payload replacement controls",
                    b"ordered content raw callback bound",
                ):
                    diagnostic = b"Native qpdf probe failed (" + label + b").\n"
                    output.write_bytes(diagnostic)
                    with self.assertRaises(QualificationFailure) as failure:
                        docker_check(sandbox, "API", (0, b""))
                    self.assertEqual(str(failure.exception), diagnostic.decode().strip())

                output.write_bytes(b"Native qpdf probe failed (original resource agreement).\nsynthetic detail\n")
                with self.assertRaises(QualificationFailure) as failure:
                    docker_check(sandbox, "API", (0, b""))
                self.assertEqual(str(failure.exception), "Native qpdf API control failed.")


class SandboxCleanupTests(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.sandbox = runtime.Sandbox(Path("/private/synthetic"))
        self.actions = []
        self.image = self.sandbox.tag
        self.container = f"{self.sandbox.name}-API"
        self.sandbox.containers.add(self.container)
        self.removal_failures = 0
        self.import_signal = False
        self.import_failure = False
        self.create_failure = False
        self.discovery_failure = False
        self.publication = None
        self.completion = None
        self.container_label = self.sandbox.name
        self.status = b"1\n"
        self.state = b'exited 1 false ""\n'
        self.enterContext(patch.object(runtime, "time", self.clock))
        self.enterContext(patch.object(runtime, "run", self.docker))
        self.enterContext(patch.object(runtime, "Sandbox", return_value=self.sandbox))
        self.original_handler = signal.signal(signal.SIGTERM, runtime.interrupted)
        self.addCleanup(signal.signal, signal.SIGTERM, self.original_handler)

    def docker(self, command, work, failure, *, capture=False, seconds):
        self.assertEqual(command[0], runtime.DOCKER)
        self.assertEqual(work, self.sandbox.work)
        self.assertGreater(seconds, 0)
        self.assertLessEqual(seconds, 60)
        if command[1] == "events":
            self.actions.append(("events", "query"))
            self.assertIn(f"label={self.sandbox.label}", command)
            if "event=import" in command:
                self.assertIn("type=image", command)
                if self.publication is not None and self.clock.now >= self.publication:
                    self.image = self.sandbox.tag
                if self.completion is not None and self.clock.now >= self.completion:
                    return IMAGE_ID.encode() + b"\n"
            elif "event=create" in command:
                self.assertIn("type=container", command)
                name = f"{self.sandbox.name}-API"
                self.assertIn(f"container={name}", command)
                if self.publication is not None and self.clock.now >= self.publication:
                    self.container = name
                if self.completion is not None and self.clock.now >= self.completion:
                    return f"{CONTAINER_ID} {name}\n".encode()
                # A completion from another container in the same sandbox does not count.
                return f"{'c' * 64} {self.sandbox.name}-version\n".encode()
            return b""
        category, operation, *args = command[1:]
        self.actions.append((category, operation))
        match category, operation:
            case "image", "import":
                self.assertEqual(args, [
                    "--change", f"LABEL {self.sandbox.label}", work / "image.tar", self.sandbox.tag,
                ])
                self.image = self.sandbox.tag
                if self.import_signal:
                    signal.raise_signal(signal.SIGTERM)
                if self.import_failure:
                    self.image = None if self.publication is not None else "<none>:<none>"
                    raise QualificationFailure(failure)
                return IMAGE_ID.encode() + b"\n"
            case "container", "create":
                self.assertEqual(args[:4], ["--name", f"{self.sandbox.name}-API", "--label", self.sandbox.label])
                self.assertIn("local", args)
                self.assertIn("mode=blocking", args)
                self.assertNotIn("--attach", args)
                if self.create_failure:
                    raise QualificationFailure(failure)
                return CONTAINER_ID.encode() + b"\n"
            case "container", "start":
                self.assertEqual(args, [CONTAINER_ID])
                return 0
            case "container", "wait":
                self.assertEqual(args, [CONTAINER_ID])
                return self.status
            case "container", "inspect":
                self.assertEqual(args[-1], CONTAINER_ID)
                return self.state
            case "container", "ls":
                self.assertIn(f"name=^/{self.sandbox.name}-", args)
                if self.discovery_failure:
                    raise QualificationFailure(failure)
                return f"{self.container} {CONTAINER_ID} {self.container_label}\n".encode() if self.container else b""
            case "container", "rm":
                self.assertEqual(args, ["--force", CONTAINER_ID])
                if self.removal_failures:
                    self.removal_failures -= 1
                    raise QualificationFailure(failure)
                self.container = None
                return 0
            case "image", "ls":
                if f"reference={self.sandbox.tag}" in args:
                    return self.image.encode() + b"\n" if self.image == self.sandbox.tag else b""
                self.assertIn(f"label={self.sandbox.label}", args)
                return f"{self.image} {IMAGE_ID}\n".encode() if self.image else b""
            case "image", "rm":
                self.assertEqual(args, ["--no-prune", IMAGE_ID if self.image == "<none>:<none>" else self.sandbox.tag])
                self.image = None
                return 0
            case _:
                self.fail(f"Unexpected synthetic runtime operation {category} {operation}")

    def test_signal_during_import_cleans_named_image_before_leaving(self):
        self.container = None
        self.image = None
        self.import_signal = True
        with self.assertRaisesRegex(QualificationFailure, "qualification was interrupted"):
            with runtime.disposable_sandbox(self.sandbox.work, self.sandbox.work / "image.tar"):
                self.fail("An interrupted import must never start a container")
        self.assertIsNone(self.image)
        self.assertEqual(self.actions[-1], ("image", "ls"))

    def test_unconfirmed_import_reaps_owned_image_without_claiming_cleanup(self):
        self.container = None
        self.image = None
        self.import_failure = True
        with self.assertRaisesRegex(QualificationFailure, "cleanup could not be verified"):
            with runtime.disposable_sandbox(self.sandbox.work, self.sandbox.work / "image.tar"):
                self.fail("An unsuccessful import must never start a container")
        self.assertIsNone(self.image)
        self.assertEqual(self.clock.now, 15)
        self.assertIn(("image", "rm"), self.actions)

    def test_delayed_image_publication_requires_terminal_import_event(self):
        self.container = None
        self.image = None
        self.import_failure = True
        self.publication = 7
        self.completion = 8
        with self.assertRaisesRegex(QualificationFailure, "sandbox image import failed"):
            with runtime.disposable_sandbox(self.sandbox.work, self.sandbox.work / "image.tar"):
                self.fail("An unsuccessful client import must never start a container")
        self.assertIsNone(self.image)
        self.assertGreaterEqual(self.clock.now, self.completion)
        self.assertIsNone(self.sandbox.pending)
        self.assertIn(("image", "rm"), self.actions)

    def test_delayed_container_publication_requires_its_own_terminal_event(self):
        self.container = None
        self.create_failure = True
        self.publication = 7
        self.completion = 8
        self.sandbox.containers.add(f"{self.sandbox.name}-version")
        with self.assertRaisesRegex(QualificationFailure, "Container creation could not be confirmed"):
            with runtime.disposable_sandbox(self.sandbox.work, self.sandbox.work / "image.tar") as sandbox:
                sandbox.execute("API", ["/probe"], self.sandbox.work / "output", "Synthetic control failed.")
        self.assertIsNone(self.container)
        self.assertGreaterEqual(self.clock.now, self.completion)
        self.assertIsNone(self.sandbox.pending)
        self.assertIn(("container", "rm"), self.actions)

    def test_empty_listings_cannot_confirm_an_ambiguous_import(self):
        self.container = None
        self.image = None
        self.sandbox.pending = ("image", "import", self.sandbox.tag, 100)
        with self.assertRaisesRegex(QualificationFailure, "cleanup could not be verified"):
            self.sandbox.cleanup()
        self.assertEqual(self.clock.now, 15)
        self.assertNotIn(("image", "rm"), self.actions)

    def test_container_with_unexpected_label_is_never_removed(self):
        self.container_label = "other-owner"
        with self.assertRaisesRegex(QualificationFailure, "cleanup could not be verified"):
            self.sandbox.cleanup()
        self.assertNotIn(("container", "rm"), self.actions)

    def test_execution_uses_daemon_result_and_separate_private_output(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "output"
            self.sandbox.image = IMAGE_ID

            def capture(command, **options):
                self.assertEqual(command[-3:], ["container", "logs", CONTAINER_ID])
                self.assertEqual(options["stderr"], subprocess.STDOUT)
                self.assertTrue(options["check"])
                self.assertGreater(options["timeout"], 0)
                options["stdout"].write(b"synthetic control\n")

            with patch.object(runtime.subprocess, "run", side_effect=capture):
                self.assertEqual(self.sandbox.execute(
                    "API", ["/probe"], output, "Synthetic control failed.", include_stderr=True,
                ), 1)
            self.assertEqual(output.read_bytes(), b"synthetic control\n")
            self.assertEqual(self.actions, [
                ("container", "create"), ("container", "start"), ("container", "wait"), ("container", "inspect"),
            ])

    def test_execution_rejects_unconfirmed_status_before_capture(self):
        self.sandbox.image = IMAGE_ID
        for state in (b'created 1 false ""', b'exited 0 false ""', b'exited 1 true ""', b'exited 1 false "error"'):
            with self.subTest(state=state), patch.object(runtime.subprocess, "run") as capture:
                self.state = state
                with self.assertRaisesRegex(QualificationFailure, "Container exit could not be confirmed"):
                    self.sandbox.execute("API", ["/probe"], self.sandbox.work / "output", "Synthetic control failed.")
                capture.assert_not_called()

    def test_retries_removal_failure_then_checks_both_resources(self):
        self.removal_failures = 1
        self.sandbox.cleanup()
        self.assertIsNone(self.container)
        self.assertIsNone(self.image)
        self.assertEqual(self.actions.count(("container", "rm")), 2)
        self.assertEqual(self.actions[-3:], [("container", "ls"), ("image", "ls"), ("image", "ls")])

    def test_persistent_container_failure_reports_timeout(self):
        self.removal_failures = 100
        with self.assertRaisesRegex(QualificationFailure, "cleanup could not be verified"):
            self.sandbox.cleanup()
        self.assertEqual(self.clock.now, 15)
        self.assertIsNotNone(self.container)
        self.assertNotIn(("image", "rm"), self.actions)

    def test_daemon_failure_cannot_be_treated_as_absence(self):
        self.discovery_failure = True
        with self.assertRaisesRegex(QualificationFailure, "cleanup could not be verified"):
            self.sandbox.cleanup()
        self.assertEqual(self.clock.now, 15)
        self.assertNotIn(("container", "rm"), self.actions)


class AppImageMountTests(unittest.TestCase):
    def test_requires_read_only_root_and_input_and_restricted_scratch(self):
        records = (
            "1 0 0:1 / / ro,relatime - overlay overlay rw",
            "2 1 0:2 / /qpdf.AppImage ro,relatime - ext4 /dev/example rw",
            "3 1 0:3 / /tmp rw,nosuid,nodev,noexec - tmpfs tmpfs rw",
        )
        with tempfile.TemporaryDirectory() as directory:
            mountinfo = Path(directory) / "mountinfo"
            cases = (
                (0, records),
                (1, (records[0].replace("ro,relatime", "rw,relatime"), *records[1:])),
                (1, (records[0], records[1].replace("ro,relatime", "rw,relatime"), records[2])),
                (1, (*records[:2], records[2].replace(",noexec", ""))),
                (1, records[:2]),
                (1, (*records, records[1])),
            )
            for expected, case in cases:
                with self.subTest(records=case):
                    mountinfo.write_text("\n".join(case) + "\n", encoding="ascii")
                    result = subprocess.run(
                        ["/bin/sh", "-ec", APPIMAGE_MOUNTS + 'check_mounts "$1"', "mount-test", mountinfo],
                        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                        timeout=3, check=False,
                    )
                    self.assertEqual(result.returncode, expected)


class AppImageExportTests(unittest.TestCase):
    def make_export(self, destination, unexpected=None):
        with tarfile.open(destination, "w", format=tarfile.USTAR_FORMAT) as archive:
            for member in sorted(APPIMAGE_MEMBERS):
                entry = tarfile.TarInfo(member.as_posix())
                if member == QPDF_LINK:
                    entry.type = tarfile.SYMTYPE
                    entry.linkname = QPDF_TARGET.as_posix()
                    archive.addfile(entry)
                else:
                    data = b"synthetic\n"
                    entry.size = len(data)
                    archive.addfile(entry, io.BytesIO(data))
            if unexpected:
                entry = tarfile.TarInfo(unexpected)
                entry.type = tarfile.SYMTYPE
                entry.linkname = "/host-only"
                archive.addfile(entry)

    def test_copies_fixed_regular_members_and_soname_link(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            export = path / "members.tar"
            upstream = path / "members"
            self.make_export(export)
            read_appimage_members(export, upstream)
            self.assertEqual((upstream / QPDF_LINK).readlink(), QPDF_TARGET)
            self.assertEqual((upstream / QPDF_LINK).read_bytes(), b"synthetic\n")

    def test_rejects_an_export_missing_the_complete_archive_padding(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            export = path / "members.tar"
            self.make_export(export)
            with export.open("r+b") as archive:
                archive.truncate(export.stat().st_size - 1)
            with self.assertRaisesRegex(QualificationFailure, "Unexpected qpdf AppImage export inventory"):
                read_appimage_members(export, path / "members")

    def test_rejects_escaping_or_duplicate_member(self):
        for name in ("../host-only", "bin/qpdf"):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                path = Path(directory)
                export = path / "members.tar"
                self.make_export(export, name)
                with self.assertRaisesRegex(QualificationFailure, "Unexpected qpdf AppImage export inventory"):
                    read_appimage_members(export, path / "members")
                self.assertFalse((path / "host-only").exists())


if __name__ == "__main__":
    unittest.main()
