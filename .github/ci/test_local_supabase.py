"""Verify that the CI runner suppresses CLI output and stops on failures."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class LocalSupabaseRunnerTests(unittest.TestCase):
    def test_stop_runs_after_success_and_each_test_failure(self):
        cases = {
            "": ["start", "test:db", "test:e2e", "stop"],
            "start": ["start", "stop"],
            "test:db": ["start", "test:db", "stop"],
            "test:e2e": ["start", "test:db", "test:e2e", "stop"],
            "stop": ["start", "test:db", "test:e2e", "stop"],
        }
        runner = Path(__file__).with_name("test-local-supabase.sh")
        for failure, steps in cases.items():
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as tmp:
                log = Path(tmp, "calls")
                pnpm = Path(tmp, "pnpm")
                pnpm.write_text(
                    """#!/usr/bin/env bash
step=$1
if [[ $step == supabase ]]; then
  step=$2
  echo 'Synthetic Supabase CLI output'
  echo 'Synthetic Supabase CLI error output' >&2
fi
echo "$step" >> "$CALL_LOG"
[[ $step != "$FAILING_STEP" ]]
""",
                    encoding="utf-8",
                )
                pnpm.chmod(0o700)
                result = subprocess.run(
                    ["bash", runner],
                    env={
                        **os.environ,
                        "PATH": f"{tmp}{os.pathsep}{os.environ['PATH']}",
                        "CALL_LOG": str(log),
                        "FAILING_STEP": failure,
                    },
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(result.returncode, int(bool(failure)))
                self.assertEqual(log.read_text(encoding="utf-8").splitlines(), steps)
                self.assertNotIn("Synthetic Supabase CLI", result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
