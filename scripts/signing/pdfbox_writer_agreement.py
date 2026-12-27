# SPDX-License-Identifier: AGPL-3.0-or-later

"""Exercise T40 and T62 on exact Node-authored synthetic PDFs."""

import base64
import json
import os
import selectors
import subprocess
import time

from pdfbox_coverage import check_coverage
from pdfbox_runtime import (
    DIRECTORY,
    MIB,
    QualificationFailure,
    require_tool,
    tool_environment,
)


CASES = (
    ("single candidate", "candidate", True, True),
    ("single filled", "filled", True, True),
    ("multi candidate", "candidate", True, True),
    ("multi filled", "filled", True, True),
    ("wrong measured facts", "candidate", True, False),
    ("stale candidate evidence", "filled", True, False),
    ("changed covered bytes", "candidate", True, False),
    ("corrupt token spelling", "filled", False, False),
    ("extra revision", "candidate", False, False),
    ("second signature", "candidate", False, False),
    ("truncation", "candidate", False, False),
)
WRITER_FAILURE = "PDFBox writer fixture process failed."
MAX_RESPONSE = 2 * MIB
MAX_FIXTURE = 160 * 1024
WRITER_SECONDS = 20


def _read_private_response(command, work):
    deadline = time.monotonic() + WRITER_SECONDS
    response = bytearray()
    try:
        with subprocess.Popen(
            command, cwd=work, env=tool_environment(work), stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        ) as writer:
            try:
                with selectors.DefaultSelector() as selector:
                    selector.register(writer.stdout, selectors.EVENT_READ)
                    while True:
                        remaining = deadline - time.monotonic()
                        if remaining <= 0 or not selector.select(remaining):
                            raise QualificationFailure(WRITER_FAILURE)
                        read_limit = min(64 * 1024, MAX_RESPONSE + 1 - len(response))
                        chunk = os.read(writer.stdout.fileno(), read_limit)
                        if not chunk:
                            break
                        response.extend(chunk)
                        if len(response) > MAX_RESPONSE:
                            raise QualificationFailure(WRITER_FAILURE)
                if writer.wait(timeout=max(0, deadline - time.monotonic())) != 0:
                    raise QualificationFailure(WRITER_FAILURE)
            finally:
                if writer.poll() is None:
                    writer.kill()
    except (OSError, subprocess.TimeoutExpired) as error:
        raise QualificationFailure(WRITER_FAILURE) from error
    return response


def _read_fixtures(work):
    node = require_tool("Node 24.23.0", "node")
    response = _read_private_response(
        [node, "--max-old-space-size=128", DIRECTORY / "pdfbox-writer-fixtures.mjs"],
        work,
    )
    try:
        fixtures = json.loads(response)
        if type(fixtures) is not dict or fixtures.keys() != {name for name, *_ in CASES}:
            raise ValueError()
        parsed = {}
        for name, fixture in fixtures.items():
            if type(fixture) is not dict or fixture.keys() != {"pdf", "coverage"}:
                raise ValueError()
            pdf = base64.b64decode(fixture["pdf"], validate=True)
            if not 0 < len(pdf) <= MAX_FIXTURE:
                raise ValueError()
            parsed[name] = (pdf, fixture["coverage"])
        return parsed
    except (TypeError, ValueError, RecursionError) as error:
        raise QualificationFailure("Invalid PDFBox writer fixture response.") from error


def _reader_agreement(command, work, pdf, coverage, kind):
    """Return only serialized-layout agreement across the two readers."""
    return coverage is not None and check_coverage(command, work, pdf, coverage, kind=kind)


def exercise_writer_agreement(command, work):
    fixtures = _read_fixtures(work)
    for name, kind, has_coverage, expected in CASES:
        pdf, coverage = fixtures[name]
        coverage_type = dict if has_coverage else type(None)
        if type(coverage) is not coverage_type:
            raise QualificationFailure(f"T40 writer control failed: {name}.")
        agreement = _reader_agreement(command, work, pdf, coverage, kind)
        # Exact boolean identity excludes CMS, signer and certificate trust claims.
        if agreement is not expected:
            raise QualificationFailure(f"PDFBox writer agreement control failed: {name}.")
