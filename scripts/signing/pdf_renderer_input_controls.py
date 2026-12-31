# SPDX-License-Identifier: AGPL-3.0-or-later
"""Exercise the pinned notice download policy without network access."""

import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pdf_renderer_inputs as inputs


class NoticeDownloadControls(unittest.TestCase):
    def test_pinned_downloads(self):
        package = b"synthetic notice package"
        wrong_digest = b"?" * len(package)
        digest = hashlib.sha256(package).hexdigest()
        location = "pool/main/s/synthetic/synthetic.deb"
        snapshot = f"{inputs.UBUNTU_SNAPSHOT}/{location}"
        archive = f"{inputs.UBUNTU_ARCHIVE['x86_64']}/{location}"
        controls = (
            ("primary", ((0, package),), None),
            ("archive", ((22, None), (0, package)), None),
            ("primary digest", ((0, wrong_digest),), "integrity check failed"),
            ("primary size", ((0, package[:-1]),), "integrity check failed"),
            ("archive digest", ((22, None), (0, wrong_digest)), "integrity check failed"),
            ("archive size", ((22, None), (0, package[:-1])), "integrity check failed"),
            ("transport error", ((7, None),), "download failed"),
        )
        for name, transfers, error in controls:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as work:
                target = Path(work) / "synthetic.deb"
                responses = iter(transfers)

                def fake_transfer(command, _work, _message, **_options):
                    status, data = next(responses)
                    self.assertEqual(command[command.index("--max-filesize") + 1], str(len(package)))
                    self.assertEqual(command[command.index("--output") + 1], target)
                    if data is not None:
                        target.write_bytes(data)
                    return status

                with patch.object(inputs, "run", side_effect=fake_transfer) as transfer:
                    if error is None:
                        inputs.fetch(snapshot, target, len(package), digest, archive_url=archive)
                        self.assertEqual(target.read_bytes(), package)
                    else:
                        with self.assertRaisesRegex(inputs.QualificationFailure, error):
                            inputs.fetch(snapshot, target, len(package), digest, archive_url=archive)
                    self.assertEqual([call.args[0][-1] for call in transfer.call_args_list],
                                     [snapshot, archive][:len(transfers)])


if __name__ == "__main__":
    unittest.main()
