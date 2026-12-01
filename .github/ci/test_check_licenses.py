"""Exercise the licence gate with fictional pnpm reports."""

import json
from pathlib import Path
import subprocess
import sys
import unittest


class LicenceGateTests(unittest.TestCase):
    def check_report(self, report):
        checker = Path(__file__).with_name("check_licenses.py")
        return subprocess.run(
            [sys.executable, checker, "npm"],
            input=json.dumps(report),
            capture_output=True,
            text=True,
            check=False,
        )

    def test_accepts_only_reviewed_declarations(self):
        package = {"name": "fictional-dependency", "versions": ["1.0.0"]}
        self.assertEqual(self.check_report({"MIT": [package]}).returncode, 0)
        for license_id in ["Unknown", "UNLICENSED", "GPL-2.0-only", "MIT AND GPL-2.0-only"]:
            with self.subTest(license_id=license_id):
                result = self.check_report({license_id: [package]})
                self.assertEqual(result.returncode, 1)
                self.assertIn("Unapproved licence", result.stderr)

    def test_rejects_empty_or_malformed_report(self):
        for report in [
            {},
            [],
            {"MIT": [{"name": "fictional-dependency"}]},
            {"MIT": [{"name": "fictional-dependency", "versions": "1.0.0"}]},
        ]:
            with self.subTest(report=report):
                self.assertEqual(self.check_report(report).returncode, 1)


if __name__ == "__main__":
    unittest.main()
