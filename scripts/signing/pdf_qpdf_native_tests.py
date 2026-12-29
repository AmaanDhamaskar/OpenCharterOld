"""Regression controls for native qpdf staging and disposable runtime cleanup."""

import io
from pathlib import Path
import signal
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_qualification import QualificationFailure
from pdf_qpdf_native_qualification import (
    APPIMAGE_MEMBERS, APPIMAGE_MOUNTS, QPDF_LINK, QPDF_TARGET, docker_check, read_appimage_members,
)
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
