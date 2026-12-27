# SPDX-License-Identifier: AGPL-3.0-or-later

"""Exercise the pinned PDFBox reader on in-memory synthetic PDFs."""

import hashlib
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import pdfbox_runtime as runtime
from pdfbox_coverage import (
    BAD_REQUEST,
    FAILED_PROCESS,
    MAX_PDF_BYTES,
    TOKEN_BYTES,
    _run_reader,
    check_coverage,
    compile_reader,
    encode_request,
)
from pdfbox_writer_agreement import exercise_writer_agreement


BLANK = b"<" + b"0" * (TOKEN_BYTES - 2) + b">"
# A visible edit to the reservation for the layout fixture only.
FILLED = b"<30AA" + BLANK[5:]
RANGE_SLOT = b"[ " + b" ".join([b"X" * 16] * 4) + b" ]"


def measure(pdf, signature, start, end, signature_object):
    return {
        "catalogObjectNumber": 1,
        "fieldObjectNumber": 5,
        "signatureObjectNumber": signature_object,
        "signature": {"start": signature, "end": pdf.index(b">>", end) + 2},
        "reservation": {"start": start, "end": end},
        "byteRange": [0, start, end, len(pdf) - end],
        "coveredSha256": hashlib.sha256(pdf[:start] + pdf[end:]).hexdigest(),
        "tokenSha256": hashlib.sha256(pdf[start:end]).hexdigest(),
        "fileSha256": hashlib.sha256(pdf).hexdigest(),
    }


def fixture(
    *, token=BLANK, fields=b"5 0 R", value=b"6 0 R", direct=False,
    signature_extra=b"", range_values=None, trailer_extra=b"", tail=b"",
    incremental=False, decoy=False,
):
    signature_prefix = b"<< /Type /Sig " + signature_extra
    signature = (
        signature_prefix + b"/Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached "
        b"/ByteRange " + RANGE_SLOT + b" "
        + (b"/Reason " + token + b" " if decoy else b"")
        + b"/Contents " + token + b" >>"
    )
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R /AcroForm 4 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>",
        b"<< /Fields [" + fields + b"] /SigFlags 3 >>",
        b"<< /FT /Sig /T (SyntheticSeal) /V " + (signature if direct else value) + b" >>",
    ]
    if not direct:
        objects.append(signature)
    pdf = bytearray(b"%PDF-1.7\n%\x81\x82\x83\x84\n")
    offsets = [0]
    for number, contents in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(f"{number} 0 obj\n".encode("ascii"))
        pdf.extend(contents + b"\nendobj\n")
    xref = len(pdf)
    pdf.extend(
        f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("ascii")
    )
    for offset in offsets[1:]:
        pdf.extend(f"{offset:010} 00000 n \n".encode("ascii"))
    pdf.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R".encode("ascii") + trailer_extra
        + f" >>\nstartxref\n{xref}\n%%EOF\n".encode("ascii")
    )
    if incremental:
        revision = len(pdf)
        pdf.extend(
            b"xref\n0 1\n0000000000 65535 f \n"
            + f"trailer\n<< /Size {len(offsets)} /Root 1 0 R /Prev {xref} >>\n".encode("ascii")
            + f"startxref\n{revision}\n%%EOF\n".encode("ascii")
        )
    pdf.extend(tail)

    signature_start = pdf.index(signature_prefix)
    start = pdf.index(b"/Reason " if decoy else b"/Contents ", signature_start)
    start = pdf.index(b"<", start)
    end = start + len(token)
    exact_range = [0, start, end, len(pdf) - end]
    values = exact_range if range_values is None else range_values(exact_range)
    numbers = [str(value).encode("ascii").ljust(16) for value in values]
    replacement = (b"[ " + b" ".join(numbers) + b" ]").ljust(len(RANGE_SLOT))
    if len(replacement) != len(RANGE_SLOT):
        raise runtime.QualificationFailure("Invalid synthetic ByteRange fixture.")
    range_position = pdf.index(RANGE_SLOT, signature_start)
    pdf[range_position:range_position + len(RANGE_SLOT)] = replacement
    pdf = bytes(pdf)
    return pdf, measure(pdf, signature_start, start, end, 5 if direct else 6)


def require_result(label, actual, expected):
    if actual != expected:
        raise runtime.QualificationFailure(f"PDFBox coverage control failed: {label}.")


def exercise_coverage(javac, jre, jars, work):
    command = compile_reader(javac, jre, jars, work)
    exercise_writer_agreement(command, work)
    blank_pdf, blank_facts = fixture()
    filled_pdf, filled_facts = fixture(token=FILLED)
    for label, (pdf, facts), kind in (
        ("blank indirect seal", (blank_pdf, blank_facts), "candidate"),
        ("blank direct seal", fixture(direct=True), "candidate"),
        ("filled seal", (filled_pdf, filled_facts), "filled"),
    ):
        require_result(label, check_coverage(command, work, pdf, facts, kind=kind), True)

    for label, (pdf, facts), kind in (
        ("blank marked filled", (blank_pdf, blank_facts), "filled"),
        ("filled marked blank", (filled_pdf, filled_facts), "candidate"),
        ("stale candidate facts", (filled_pdf, blank_facts), "filled"),
        ("changed field reference", fixture(fields=b"3 0 R"), "candidate"),
        ("changed value reference", fixture(value=b"3 0 R"), "candidate"),
        ("missing generation-zero value", fixture(value=b"6 1 R"), "candidate"),
        ("extra field", fixture(fields=b"5 0 R 3 0 R"), "candidate"),
        ("shifted range", fixture(range_values=lambda r: [0, r[1] - 1, r[2], r[3]]), "candidate"),
        ("wrapped range", fixture(range_values=lambda r: [0, r[1] + 2**32, r[2], r[3]]), "candidate"),
        ("indirect range value", fixture(range_values=lambda r: [0, "6 0 R", r[2], r[3]]), "candidate"),
        ("float range value", fixture(range_values=lambda r: [0, f"{r[1]}.0", r[2], r[3]]), "candidate"),
        ("token at wrong location", fixture(decoy=True), "candidate"),
        ("lowercase token", fixture(token=FILLED.lower()), "filled"),
        ("malformed token", fixture(token=b"<SYNTHETIC" + FILLED[10:]), "filled"),
        ("dictionary repair warning", fixture(signature_extra=b"@ "), "candidate"),
        ("unsupported previous revision", fixture(trailer_extra=b" /Prev 0"), "candidate"),
        ("incremental revision", fixture(incremental=True), "candidate"),
        ("trailing data", fixture(tail=b"SYNTHETIC_TRAILING_DATA"), "candidate"),
    ):
        actual = check_coverage(command, work, pdf, facts, kind=kind)
        require_result(label, actual, False)

    disagreements = (
        ("catalog identity", "catalogObjectNumber", 2),
        ("field identity", "fieldObjectNumber", 3),
        ("signature identity", "signatureObjectNumber", 3),
        ("signature span", "signature", {"start": blank_facts["signature"]["start"] + 1,
                                         "end": blank_facts["signature"]["end"]}),
        ("incorrect byte range", "byteRange", [0, 1, 2, 3]),
        ("covered hash", "coveredSha256", "a" * 64),
        ("token hash", "tokenSha256", "a" * 64),
        ("file hash", "fileSha256", "a" * 64),
    )
    for label, key, replacement in disagreements:
        facts = {**blank_facts, key: replacement}
        require_result(label, check_coverage(command, work, blank_pdf, facts, kind="candidate"), False)

    frame = encode_request(blank_pdf, blank_facts, kind="candidate")
    for label, bad_frame in (
        ("empty frame", b""),
        ("wrong protocol", b"BAD!" + frame[4:]),
        ("wrong phase", frame[:4] + b"\x02" + frame[5:]),
        ("oversized request", frame[:5] + (MAX_PDF_BYTES + 1).to_bytes(4, "big") + frame[9:]),
        ("truncated payload", frame[:-9]),
        ("trailing frame bytes", frame + b"SYNTHETIC_EXTRA_BYTES"),
    ):
        require_result(label, _run_reader(command, work, bad_frame), False)

    # Validate failure messages before printing any qualification status.
    try:
        check_coverage(command, work, blank_pdf, {"fileSha256": "SYNTHETIC_INPUT"}, kind="candidate")
    except runtime.QualificationFailure as error:
        require_result("fixed frame diagnostic", str(error), BAD_REQUEST)
    else:
        raise runtime.QualificationFailure("Invalid PDFBox frame was accepted.")

    noisy_child = [
        sys.executable, "-I", "-c",
        "import sys; data=sys.stdin.buffer.read(); "
        "sys.stdout.buffer.write(data); sys.stderr.buffer.write(data); sys.exit(8)",
    ]
    try:
        check_coverage(noisy_child, work, blank_pdf, blank_facts, kind="candidate")
    except runtime.QualificationFailure as error:
        require_result("fixed child diagnostic", str(error), FAILED_PROCESS)
    else:
        raise runtime.QualificationFailure("Unexpected PDFBox process status was accepted.")


if __name__ == "__main__":
    result = runtime.main(after_smoke=exercise_coverage)
    if result == 0:
        print("Independent PDFBox seal coverage and exact writer agreement controls passed.")
    sys.exit(result)
