"""Failure controls for the disposable PDFBox runtime qualification."""

from contextlib import redirect_stderr, redirect_stdout
import hashlib
from io import StringIO
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile


sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import pdfbox_runtime as runtime


class PdfBoxRuntimeTests(unittest.TestCase):
    def test_only_linux_glibc_architectures_have_pins(self):
        with patch.object(runtime.sys, "platform", "linux"), patch.object(
            runtime.os, "confstr", return_value="glibc 2.39"
        ):
            for machine, jre_arch, java_arch in (
                ("x86_64", "x64", "amd64"),
                ("aarch64", "aarch64", "aarch64"),
            ):
                with self.subTest(machine=machine), patch.object(
                    runtime.platform, "machine", return_value=machine
                ):
                    self.assertEqual(runtime.select_architecture()[:2], (jre_arch, java_arch))
            with patch.object(runtime.platform, "machine", return_value="riscv64"):
                with self.assertRaisesRegex(runtime.QualificationFailure, "architecture is unsupported"):
                    runtime.select_architecture()
        with patch.object(runtime.sys, "platform", "linux"), patch.object(
            runtime.os, "confstr", return_value=None
        ), self.assertRaisesRegex(runtime.QualificationFailure, "requires Linux with glibc"):
            runtime.select_architecture()
        with patch.object(runtime.sys, "platform", "darwin"), self.assertRaisesRegex(
            runtime.QualificationFailure, "requires Linux with glibc"
        ):
            runtime.select_architecture()

    def test_missing_tool_is_rejected(self):
        with patch.object(runtime.shutil, "which", return_value=None):
            for tool in ("curl", "javac"):
                with self.subTest(tool=tool), self.assertRaisesRegex(
                    runtime.QualificationFailure, f"requires {tool}"
                ):
                    runtime.require_tool(tool, tool)

    def test_curl_and_libcurl_version_gate(self):
        architecture = runtime.ARCHITECTURES["x86_64"]
        with tempfile.TemporaryDirectory() as directory, patch.object(
            runtime.subprocess, "run"
        ) as run, patch.object(runtime, "download") as download:
            work = Path(directory)
            run.return_value.returncode = 0
            for banner in (
                b"curl 8.3.0 (test-linux) libcurl/8.4.0 TLS\n",
                b"curl 8.4.0 (test-linux) libcurl/8.3.0 TLS\n",
                b"curl 8.4.0 (test-linux) libcurl/unknown\n",
            ):
                with self.subTest(banner=banner), self.assertRaisesRegex(
                    runtime.QualificationFailure, r"requires curl and libcurl 8\.4\.0 or later"
                ):
                    run.return_value.stdout = banner
                    runtime.install_and_smoke("curl", "javac", work, architecture)

            download.assert_not_called()
            for version in (b"8.4.0", b"8.10.1"):
                with self.subTest(version=version):
                    run.return_value.stdout = b"curl %s (test-linux) libcurl/%s TLS\n" % (version, version)
                    runtime.require_curl_version("curl", work)
            self.assertEqual(run.call_args.args[0], ["curl", "-q", "--version"])
            self.assertEqual(run.call_args.kwargs["stdout"], subprocess.PIPE)
            self.assertEqual(run.call_args.kwargs["stderr"], subprocess.DEVNULL)

    def test_wrong_archive_or_jar_is_rejected_before_use(self):
        architecture = runtime.ARCHITECTURES["x86_64"]
        sample = b"synthetic tampered download"
        sample_hash = hashlib.sha256(sample).hexdigest()
        checks = [
            (architecture, "OpenJDK21U-jre_x64_linux_hotspot_21.0.13.1_2.tar.gz"),
            ((*architecture[:2], sample_hash), "pdfbox-3.0.7.jar"),
        ]

        def write_download(command, work, seconds, _failure):
            self.assertTrue(command[-1].startswith("https://"))
            self.assertLessEqual(seconds, 50)
            self.assertIn("--max-filesize", command)
            command[-2].write_bytes(sample)

        with tempfile.TemporaryDirectory() as directory, patch.object(
            runtime, "run_tool", side_effect=write_download
        ), patch.object(runtime, "require_curl_version"), patch.object(
            runtime, "extract_jre"
        ) as extract, patch.object(runtime, "check_jar_identity") as identify, patch.object(
            runtime, "smoke"
        ) as smoke:
            for selected, artifact in checks:
                with self.subTest(artifact=artifact), self.assertRaisesRegex(
                    runtime.QualificationFailure, f"{artifact} SHA-256 mismatch"
                ):
                    runtime.install_and_smoke("curl", "javac", Path(directory), selected)
            extract.assert_not_called()
            identify.assert_not_called()
            smoke.assert_not_called()

    def test_jar_identity_notices_and_classpath_are_checked(self):
        for pin in (runtime.JARS[0], runtime.JARS[-1]):
            with self.subTest(artifact=pin.artifact):
                self.check_jar(pin)

    def check_jar(self, pin):
        with tempfile.TemporaryDirectory() as directory:
            jar_path = Path(directory) / pin.filename
            properties = f"META-INF/maven/{pin.group}/{pin.artifact}/pom.properties"
            for version, line_end, attribute, include_notice, accepted in (
                (pin.version, "\n", "", True, True),
                (pin.version, "\r", "Synthetic-Attribute: permitted", True, True),
                ("0.0.0", "\n", "", True, False),
                (pin.version, "\n", "Class-Path: unexpected.jar", True, False),
                (pin.version, "\r\n", "Class-Path: unexpected.jar", True, False),
                (pin.version, "\r", "cLaSs-PaTh: unexpected.jar", True, False),
                (pin.version, "\n", "", False, False),
            ):
                with self.subTest(
                    version=version, line_end=line_end, attribute=attribute, notice=include_notice
                ):
                    with zipfile.ZipFile(jar_path, "w") as jar:
                        jar.writestr(
                            properties, f"groupId={pin.group}\nartifactId={pin.artifact}\nversion={version}\n"
                        )
                        manifest = line_end.join(("Manifest-Version: 1.0", attribute, "", ""))
                        jar.writestr("META-INF/MANIFEST.MF", manifest)
                        jar.writestr(f"META-INF/LICENSE{pin.notice_suffix}", "synthetic-license")
                        if include_notice:
                            jar.writestr(f"META-INF/NOTICE{pin.notice_suffix}", "synthetic-notice")
                    if accepted:
                        runtime.check_jar_identity(jar_path, pin)
                    else:
                        with self.assertRaisesRegex(runtime.QualificationFailure, "metadata or notices"):
                            runtime.check_jar_identity(jar_path, pin)

    def test_process_is_bounded_and_environment_is_allowlisted(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(
            os.environ, {"JAVA_TOOL_OPTIONS": "synthetic-unexpected-jvm-option",
                         "CLASSPATH": "/synthetic/fallback"}
        ):
            work = Path(directory)
            runtime.run_tool(
                [sys.executable, "-I", "-c",
                 "import os; assert 'JAVA_TOOL_OPTIONS' not in os.environ and 'CLASSPATH' not in os.environ"],
                work, 5, "Synthetic environment failure.",
            )
            with self.assertRaisesRegex(runtime.QualificationFailure, "Synthetic timeout"):
                runtime.run_tool(
                    [sys.executable, "-I", "-c", "import time; time.sleep(10)"],
                    work, 0.2, "Synthetic timeout.",
                )
            with patch.object(runtime.subprocess, "run") as run:
                run.return_value.returncode = 0
                runtime.run_tool(["synthetic"], work, 5, "Synthetic child failure.")
                for channel in ("stdin", "stdout", "stderr"):
                    self.assertEqual(run.call_args.kwargs[channel], subprocess.DEVNULL)

    def test_private_scratch_is_removed_on_success_and_failure(self):
        def use_scratch(_curl, _compiler, work, _architecture):
            self.assertEqual(stat.S_IMODE(work.stat().st_mode), 0o700)
            (work / "synthetic-runtime").write_text("temporary", encoding="ascii")
            if fail:
                raise runtime.QualificationFailure("Synthetic qualification failure.")

        with tempfile.TemporaryDirectory() as directory, patch.object(
            runtime, "select_architecture", return_value=runtime.ARCHITECTURES["x86_64"]
        ), patch.object(runtime, "require_tool", return_value=Path("/synthetic/tool")), patch.object(
            runtime, "install_and_smoke", side_effect=use_scratch
        ):
            parent = Path(directory)
            for fail in (False, True):
                with self.subTest(fail=fail):
                    if fail:
                        with self.assertRaisesRegex(runtime.QualificationFailure, "Synthetic qualification failure"):
                            runtime.qualify(parent, "javac")
                    else:
                        runtime.qualify(parent, "javac")
                    self.assertEqual(list(parent.iterdir()), [])

    def test_cleanup_failure_suppresses_success(self):
        output, errors = StringIO(), StringIO()
        with patch.object(sys, "argv", ["pdfbox_runtime.py"]), patch.object(
            runtime.resource, "setrlimit"
        ), patch.object(runtime.signal, "signal"), patch.object(
            runtime, "select_architecture", return_value=runtime.ARCHITECTURES["x86_64"]
        ), patch.object(runtime, "require_tool"), patch.object(runtime, "install_and_smoke"), patch.object(
            runtime.tempfile, "TemporaryDirectory"
        ) as scratch, redirect_stdout(output), redirect_stderr(errors):
            scratch.return_value.__enter__.return_value = "/synthetic/private-scratch"
            scratch.return_value.__exit__.side_effect = PermissionError("synthetic raw cleanup detail")
            self.assertEqual(runtime.main(), 1)
        self.assertEqual(output.getvalue(), "")
        self.assertEqual(errors.getvalue(), "PDFBox scratch or cleanup failed.\n")


if __name__ == "__main__":
    unittest.main()
