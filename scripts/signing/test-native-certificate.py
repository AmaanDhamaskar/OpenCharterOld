"""Run the bundle or seal-policy fixture binary with private diagnostics."""

from pathlib import Path
import sys
from tempfile import TemporaryDirectory


# Isolated Python does not search the script directory for sibling modules.
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from certificate_test_support import (
    BUILD_ENV, DIRECTORY, NATIVE, ControlFailure, run_private, run_suite,
)


SUITES = {
    "bundle": ("bundle-inspection-test.c", "Bundle inspection"),
    "policy": ("certificate-policy-test.c", "Seal certificate policy"),
}


def expect_success(result, label):
    if result.returncode != 0:
        raise ControlFailure(label)


def test_controls(suite, source, label):
    if len(sys.argv) != 3:
        raise ValueError
    prefix = Path(sys.argv[2]).resolve(strict=True)
    with TemporaryDirectory(prefix="opencharter-certificate-controls-") as directory:
        executable = Path(directory) / "fixture"
        build_env = {**BUILD_ENV, "TMPDIR": "."}
        expect_success(run_private(
            ["/bin/bash", DIRECTORY / "verify-openssl.sh", prefix], env=build_env, cwd=directory,
        ), "A qualified OpenSSL prefix is required.")
        link_options = ["-Wl,--wrap=PKCS12_parse"] if suite == "bundle" else []
        expect_success(run_private(
            [
                "/usr/bin/gcc", "-std=c11", "-Wall", "-Wextra", "-Werror",
                "-I", prefix / "include", NATIVE / "bundle-inspection.c", NATIVE / source,
                prefix / "lib/libcrypto.a", *link_options, "-pthread", "-ldl", "-o", executable,
            ],
            env=build_env, cwd=directory,
        ), f"{label} controls could not be built.")
        data = None
        if suite == "policy":
            result = run_private([prefix / "bin/openssl", "rand", "-hex", "32"], capture=True)
            expect_success(result, "Seal certificate policy protection could not be generated.")
            data = result.stdout
        expect_success(
            run_private([executable], data=data, cwd=directory), f"{label} controls failed.",
        )


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in SUITES:
        print("A certificate fixture suite is required.", file=sys.stderr)
        return 1
    suite = sys.argv[1]
    source, label = SUITES[suite]
    return run_suite(
        lambda: test_controls(suite, source, label),
        passed=f"{label} controls passed.",
        failed=f"{label} controls failed.",
    )


if __name__ == "__main__":
    sys.exit(main())
