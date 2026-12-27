# SPDX-License-Identifier: AGPL-3.0-or-later

"""Private qualification harness for the independent PDF seal reader."""

import re
import struct
import subprocess

from pdfbox_runtime import (
    DIRECTORY,
    MIB,
    QualificationFailure,
    compile_probe,
    java_command,
    tool_environment,
)


MAX_PDF_BYTES = 24 * MIB
TOKEN_BYTES = 2 * 32 * 1024 + 2
REQUEST = struct.Struct(">4sB12I32s32s32s")
PHASES = {"candidate": 0, "filled": 1}
BAD_REQUEST = "Invalid PDFBox coverage request."
FAILED_PROCESS = "PDFBox coverage process failed."
REJECTED = 2


def compile_reader(javac, jre, jars, work):
    classes = work / "coverage-classes"
    source = DIRECTORY.parents[1] / "packages/signing/native/PdfBoxSealCoverage.java"
    compile_probe(javac, jars, work, classes, source, "PDFBox coverage compilation failed.")
    return java_command(jre, jars, work, classes, "PdfBoxSealCoverage")


def _integer(value, maximum):
    if type(value) is not int or not 0 <= value <= maximum:
        raise QualificationFailure(BAD_REQUEST)
    return value


def _digest(value):
    if type(value) is not str or re.fullmatch(r"[a-f0-9]{64}", value) is None:
        raise QualificationFailure(BAD_REQUEST)
    return bytes.fromhex(value)


def encode_request(pdf, coverage, *, kind):
    """Adapt the T40 coverage object to the fixed binary frame."""
    if (
        type(pdf) is not bytes or not TOKEN_BYTES < len(pdf) <= MAX_PDF_BYTES
        or type(kind) is not str or kind not in PHASES
        or type(coverage) is not dict
    ):
        raise QualificationFailure(BAD_REQUEST)
    try:
        object_numbers = [
            _integer(coverage[key], 16_383)
            for key in ("catalogObjectNumber", "fieldObjectNumber", "signatureObjectNumber")
        ]
        spans = [
            _integer(coverage[key][edge], len(pdf))
            for key in ("signature", "reservation") for edge in ("start", "end")
        ]
        byte_range = coverage["byteRange"]
        if type(byte_range) not in (list, tuple) or len(byte_range) != 4:
            raise QualificationFailure(BAD_REQUEST)
        byte_range = [_integer(value, len(pdf)) for value in byte_range]
        digests = [
            _digest(coverage[key]) for key in ("coveredSha256", "tokenSha256", "fileSha256")
        ]
    except (KeyError, TypeError) as error:
        raise QualificationFailure(BAD_REQUEST) from error
    return REQUEST.pack(
        b"OPC1", PHASES[kind], len(pdf), *object_numbers, *spans, *byte_range, *digests,
    ) + pdf


def _run_reader(command, work, request):
    # Only the fixed exit code is returned. JVM/PDFBox output never reaches the caller.
    try:
        result = subprocess.run(
            command, cwd=work, env=tool_environment(work), timeout=15, input=request,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise QualificationFailure(FAILED_PROCESS) from error
    if result.returncode not in (0, REJECTED):
        raise QualificationFailure(FAILED_PROCESS)
    return result.returncode == 0


def check_coverage(command, work, pdf, coverage, *, kind):
    """Compare the immutable PDF snapshot against independently checked T40 facts."""
    return _run_reader(command, work, encode_request(pdf, coverage, kind=kind))
