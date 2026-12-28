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
import time
import unittest
from unittest.mock import call, patch
import zipfile


sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import pdfbox_runtime as runtime


def transfer(command, code, status, data=b"", *, metadata=None):
    output = command[command.index("--output") + 1]
    if data:
        output.write_bytes(data)
    summary = f"{status:03d} {len(data)}\n".encode("ascii") if metadata is None else metadata
    return subprocess.CompletedProcess(command, code, stdout=summary)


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

        def write_download(command, _work, seconds, _failure, *, capture_stdout):
            self.assertTrue(command[-1].startswith("https://"))
            self.assertLessEqual(seconds, 50)
            self.assertTrue(capture_stdout)
            self.assertIn("--max-filesize", command)
            return transfer(command, 0, 200, sample)

        with tempfile.TemporaryDirectory() as directory, patch.object(
            runtime, "call_tool", side_effect=write_download
        ) as run, patch.object(runtime, "require_curl_version"), patch.object(
            runtime, "extract_jre"
        ) as extract, patch.object(runtime, "check_jar_identity") as identify, patch.object(
            runtime, "smoke"
        ) as smoke:
            for (selected, artifact), attempts in zip(checks, (1, 2), strict=True):
                with self.subTest(artifact=artifact), self.assertRaisesRegex(
                    runtime.QualificationFailure, f"{artifact} SHA-256 mismatch"
                ):
                    runtime.install_and_smoke("curl", "javac", Path(directory), selected)
                self.assertEqual(run.call_count, attempts)
                run.reset_mock()
            extract.assert_not_called()
            identify.assert_not_called()
            smoke.assert_not_called()

    def download_pin(self, work, budget, artifact=b"valid", limit=12):
        pin = runtime.JARS[0]
        return runtime.download(
            "curl", work, pin.filename, pin.url, hashlib.sha256(artifact).hexdigest(), limit, budget,
        )

    def test_transient_recovery_uses_new_private_file_and_shared_accounting(self):
        responses = iter([(28, 200, b"part"), (22, 503, b""), (0, 200, b"valid")])
        outputs = []

        def run(command, **options):
            output = command[-2]
            self.assertFalse(output.exists())
            self.assertTrue(all(not prior.parent.exists() for prior in outputs))
            self.assertEqual(stat.S_IMODE(output.parent.stat().st_mode), 0o700)
            outputs.append(output)
            self.assertEqual(command[-1], runtime.JARS[0].url)
            self.assertEqual(command[:2], ["curl", "-q"])
            self.assertEqual(command[command.index("--max-redirs") + 1], "3")
            self.assertEqual(command[command.index("--max-time") + 1], "45.000")
            self.assertEqual(command[command.index("--connect-timeout") + 1], "10")
            for flag in ("--proto", "--proto-redir"):
                self.assertEqual(command[command.index(flag) + 1], "=https")
            self.assertNotIn("--insecure", command)
            self.assertEqual(options["env"], runtime.tool_environment(work))
            self.assertEqual(options["timeout"], 50)
            self.assertEqual(options["stdout"], subprocess.PIPE)
            self.assertEqual(options["stderr"], subprocess.DEVNULL)
            return transfer(command, *next(responses))

        budget = runtime.DownloadBudget(time.monotonic() + 70, 15)
        with tempfile.TemporaryDirectory() as directory, patch.object(
            runtime.subprocess, "run", side_effect=run,
        ) as process, patch.object(runtime.time, "sleep") as sleep:
            work = Path(directory)
            result = self.download_pin(work, budget)
            self.assertEqual(result.read_bytes(), b"valid")
            self.assertEqual(list(work.iterdir()), [result])
            self.assertEqual(len(set(outputs)), 3)
            self.assertEqual(sleep.call_args_list, [call(1), call(2)])
            self.assertEqual(
                [args.args[0][args.args[0].index("--max-filesize") + 1]
                 for args in process.call_args_list],
                ["12", "11", "11"],
            )
            self.assertEqual(budget.bytes_left, 6)

    def test_retry_attempt_and_shared_time_limits(self):
        for deadline, expected_calls, expected_time in ((11, 1, 1), (70, 3, 50)):
            with self.subTest(deadline=deadline), tempfile.TemporaryDirectory() as directory, \
                 patch.object(runtime.time, "monotonic", return_value=10), \
                 patch.object(runtime.time, "sleep") as sleep, \
                 patch.object(runtime.subprocess, "run", side_effect=lambda command, **_: (
                     transfer(command, 7, 0)
                 )) as run:
                work = Path(directory)
                with self.assertRaisesRegex(runtime.QualificationFailure, "download failed"):
                    self.download_pin(work, runtime.DownloadBudget(deadline, 15))
                self.assertEqual(run.call_count, expected_calls)
                self.assertEqual(run.call_args.kwargs["timeout"], expected_time)
                command = run.call_args.args[0]
                self.assertEqual(command[command.index("--max-time") + 1],
                                 "1.000" if expected_time == 1 else "45.000")
                self.assertEqual(sleep.call_args_list, [call(1), call(2)][:expected_calls - 1])
                self.assertEqual(list(work.iterdir()), [])

    def test_shared_byte_limit_covers_successes_and_partial_failures(self):
        budget = runtime.DownloadBudget(time.monotonic() + 70, 7)
        outputs = iter([(0, 200, b"valid"), (18, 200, b"bo")])
        with tempfile.TemporaryDirectory() as directory, patch.object(
            runtime.subprocess, "run", side_effect=lambda command, **_: transfer(command, *next(outputs)),
        ) as run, patch.object(runtime.time, "sleep") as sleep:
            work = Path(directory)
            result = self.download_pin(work, budget)
            other = runtime.JARS[1]
            with self.assertRaisesRegex(runtime.QualificationFailure, "download failed"):
                runtime.download("curl", work, other.filename, other.url, other.sha256, 12, budget)
            self.assertEqual(run.call_count, 2)
            command = run.call_args.args[0]
            self.assertEqual(command[command.index("--max-filesize") + 1], "2")
            self.assertEqual(budget.bytes_left, 0)
            sleep.assert_not_called()
            self.assertEqual(list(work.iterdir()), [result])

    def test_permanent_errors_and_invalid_transfer_metadata_never_retry(self):
        for code, status, data, metadata in (
            (6, 0, b"", None), (18, 206, b"part", None), (22, 403, b"", None),
            (22, 404, b"", None), (22, 501, b"", None), (23, 200, b"part", None),
            (28, 404, b"", None), (35, 0, b"", None), (47, 302, b"", None),
            (55, 200, b"part", None), (56, 200, b"part", None), (60, 0, b"", None),
            (63, 200, b"", None), (0, 206, b"valid", None), (0, 200, b"", None),
            (28, 200, b"part", b"synthetic unexpected metadata\n"),
            (28, 200, b"part", b"200 3\n"), (28, 200, b"over the limit", None),
        ):
            with self.subTest(code=code, status=status, metadata=metadata), \
                 tempfile.TemporaryDirectory() as directory, patch.object(
                     runtime.subprocess, "run",
                     side_effect=lambda command, **_: transfer(command, code, status, data, metadata=metadata),
                 ) as run, patch.object(runtime.time, "sleep") as sleep:
                work = Path(directory)
                with self.assertRaisesRegex(runtime.QualificationFailure, "download failed"):
                    self.download_pin(work, runtime.DownloadBudget(time.monotonic() + 70, 15))
                run.assert_called_once()
                sleep.assert_not_called()
                self.assertEqual(list(work.iterdir()), [])

    def test_local_spawn_errors_and_watchdog_timeout_never_retry(self):
        for error in (PermissionError(), subprocess.TimeoutExpired("curl", 50)):
            with self.subTest(error=type(error)), tempfile.TemporaryDirectory() as directory, \
                 patch.object(runtime.subprocess, "run", side_effect=error) as run, \
                 patch.object(runtime.time, "sleep") as sleep:
                work = Path(directory)
                with self.assertRaisesRegex(runtime.QualificationFailure, "download failed"):
                    self.download_pin(work, runtime.DownloadBudget(time.monotonic() + 70, 15))
                run.assert_called_once()
                sleep.assert_not_called()
                self.assertEqual(list(work.iterdir()), [])

    def test_failed_integrity_after_retry_stops_before_qualification(self):
        outputs = iter([(18, 200, b"part"), (0, 200, b"tampered")])
        with tempfile.TemporaryDirectory() as directory, patch.object(
            runtime, "require_curl_version",
        ), patch.object(
            runtime.subprocess, "run", side_effect=lambda command, **_: transfer(command, *next(outputs)),
        ) as run, patch.object(runtime.time, "sleep") as sleep, patch.object(
            runtime, "extract_jre"
        ) as extract, patch.object(runtime, "check_jar_identity") as identify, patch.object(
            runtime, "smoke"
        ) as smoke:
            work = Path(directory)
            with self.assertRaisesRegex(runtime.QualificationFailure, "SHA-256 mismatch"):
                runtime.install_and_smoke("curl", "javac", work, runtime.ARCHITECTURES["x86_64"])
            self.assertEqual(run.call_count, 2)
            sleep.assert_called_once_with(1)
            extract.assert_not_called()
            identify.assert_not_called()
            smoke.assert_not_called()
            self.assertEqual(list(work.iterdir()), [])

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
