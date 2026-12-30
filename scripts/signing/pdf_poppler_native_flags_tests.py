"""Denial controls for the native source compiler evidence."""

import io
from pathlib import Path
import shlex
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_poppler_native_flags import COMPILER, CORE, MACHINE, STRICT, evidence, qualify


class CompilerEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        self.work = Path(self.scratch.name)
        (self.work / "compiled").mkdir()
        self.required = CORE | {"splash/Splash.cc", "splash/SplashBitmap.cc", "splash/SplashState.cc"}

    def command(self, source, architecture):
        origin = self.work / "source" / source
        origin.parent.mkdir(parents=True, exist_ok=True)
        origin.touch()
        output = source.replace("/", "_") + ".o"
        (self.work / "compiled" / output).write_bytes(b"synthetic object")
        return [
            COMPILER, *sorted(MACHINE[architecture] | STRICT), "-O2",
            "-include", str(self.work / "strict-fp.h"), "-o", output, "-c", str(origin),
        ]

    def test_fp_flags_on_both_native_targets(self):
        for target in MACHINE:
            with self.subTest(target=target):
                source = "poppler/Page.cc"
                command = self.command(source, target)
                self.assertEqual(qualify(command, target, self.work)[0], source)
                for flag in ("-Ofast", "-ffast-math", "-ffp-contract=fast", "-mfpmath=387", "-flto"):
                    with self.assertRaises(ValueError):
                        qualify([*command, flag], target, self.work)
                with self.assertRaises(ValueError):
                    qualify([word for word in command if word != "-fexcess-precision=standard"], target, self.work)

    def test_requires_each_source_once(self):
        commands = [self.command(source, "arm64") for source in sorted(self.required)]
        lines = [f"[{i}/{len(commands)}] {shlex.join(command)}\n" for i, command in enumerate(commands, 1)]
        self.assertEqual(len(evidence(io.StringIO("".join(lines)), "arm64", self.work)), 2)
        for invalid in (lines[1:], [*lines, lines[0]]):
            with self.assertRaises(ValueError):
                evidence(io.StringIO("".join(invalid)), "arm64", self.work)


if __name__ == "__main__":
    unittest.main()
