"""Regression controls for native qpdf staging and disposable runtime cleanup."""

import io
from pathlib import Path
import signal
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_qualification import QualificationFailure
from pdf_qpdf_native_qualification import APPIMAGE_MEMBERS, QPDF_LINK, QPDF_TARGET, read_appimage_members
import pdf_qpdf_native_sandbox as runtime


IMAGE_ID = "sha256:" + "a" * 64


class Clock:
    now = 0

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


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
        self.discovery_failure = False
        self.enterContext(patch.object(runtime, "time", self.clock))
        self.enterContext(patch.object(runtime, "run", self.docker))
        self.enterContext(patch.object(runtime, "Sandbox", return_value=self.sandbox))
        self.original_handler = signal.signal(signal.SIGTERM, runtime.interrupted)
        self.addCleanup(signal.signal, signal.SIGTERM, self.original_handler)

    def docker(self, command, work, failure, *, capture=False, offline=True, seconds=20):
        self.assertEqual(command[0], runtime.DOCKER)
        self.assertEqual(work, self.sandbox.work)
        self.assertFalse(offline)
        self.assertGreater(seconds, 0)
        self.assertLessEqual(seconds, 60)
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
                    self.image = "<none>:<none>"
                    raise QualificationFailure(failure)
                return IMAGE_ID.encode() + b"\n"
            case "container", "ls":
                self.assertIn(f"name=^/{self.sandbox.name}-", args)
                if self.discovery_failure:
                    raise QualificationFailure(failure)
                return self.container.encode() + b"\n" if self.container else b""
            case "container", "rm":
                self.assertEqual(args, ["--force", self.container])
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
                self.assertEqual(args, ["--no-prune", IMAGE_ID if self.import_failure else self.sandbox.tag])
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

    def test_failed_import_reaps_owned_image_without_tag(self):
        self.container = None
        self.image = None
        self.import_failure = True
        with self.assertRaisesRegex(QualificationFailure, "sandbox image import failed"):
            with runtime.disposable_sandbox(self.sandbox.work, self.sandbox.work / "image.tar"):
                self.fail("An unsuccessful import must never start a container")
        self.assertIsNone(self.image)
        self.assertEqual(self.actions[-1], ("image", "ls"))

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
