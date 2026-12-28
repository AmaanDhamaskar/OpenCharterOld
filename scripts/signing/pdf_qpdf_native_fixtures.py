# SPDX-License-Identifier: AGPL-3.0-or-later
"""Compile fixed synthetic T99, T139 and T149 evidence into the test probe."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
import sys

from pdf_inspector_qualification import QualificationFailure

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/worker/src/signing"))
from pdf_inspector_frame import FrameBudget, _HEADER, _ID, _PAGE, _PREFIX, _STREAM
from pdf_inspector_preflight import _PdfString, _Reference, _read_preflight
from pdf_inspector_projection import _project_preflight

PLAIN = b"q\nQ\n"
BOX = (0, 0, 72_000_000, 72_000_000)


def make_preflight(
    *, full=False, warning=False, projected=False, header_eol=b"\n", stream_markers=False,
    value_agreement=False, reference_to_null=False,
):
    # Construct the PDF and frame separately. The serialized layout facts below
    # come from T139's scan, including the offsets and top-level value tokens.
    bodies = {
        1: b"<< /Type /Catalog /Pages 2 0 R >>",
        2: b"<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 72 72] >>",
        3: b"<< /Type /Page /Parent 2 0 R",
    }
    payload = b"q\n% stream\nQ\n" if stream_markers else PLAIN
    stream_start = b"<< /Length 4 >>\nstream\n"
    if stream_markers:
        stream_start = (
            b"<< /L#65ngth " + str(len(payload)).encode("ascii") +
            rb" /Note (escaped \) and (nested >>) stream\ntext)"
            b" /Nested [<< /Length 99 >> /Length 3 0 R <3e3e>]"
            b" % >> stream\n>>\r\nstream\r\n"
        )
    if full:
        bodies[3] += b" /Contents 4 0 R"
        bodies.update({
            4: stream_start + payload + b"\nendstream",
            5: b"<< /Producer (Synthetic) >>",
            6: b"% Detached value\nnull",
            7: b"[null true 1]",
            8: b"(Synthetic)",
            9: b"/Probe",
            10: b"-1",
            11: b".25",
            12: b"false",
            13: b"<< >>",
        })
    if projected:
        bodies[3] = b"<< /Type /Page /Parent 2 0 R /Contents [4 0 R 14 0 R]"
        bodies.update({
            7: b"[null true [+0001 -.25] <0fA> /A#ff [14 0 R]]",
            8: rb"(A\000\377\(B\))",
            9: b"/Probe#80",
            10: b"-0001",
            11: b"+.25",
            13: b"<< /A#ff [false null] /B#2f null >>",
            14: b"<< /Length 0 >>\nstream\n\nendstream",
        })
    if value_agreement:
        bodies[4] = (
            b"<< /Length 4 /StreamCheck [true << /Inner#ff null >>] >>\n"
            b"stream\n" + payload + b"\nendstream"
        )
        bodies[15] = (
            b"<< /Cycle 16 0 R /Self 15 0 R /Limits ["
            b"+0009223372036854775807 -9223372036854775808 -000 "
            b"+000.123456789012345678901234567890 1.] "
            b"/Box << /Only null >> /Pair [301 302] /Name /#2f#23#ff "
            b"/Bytes (a\r\nb\\\r\nc\\777) /Empty <> >>"
        )
        # qpdf stores arrays containing over 100 direct nulls sparsely.
        middle = b"6 0 R" if reference_to_null else b"null"
        bodies[16] = b"[" + b"null " * 101 + b"15 0 R " + middle + b" 15 0 R 998]"
    if warning:
        # T139 admits the lexical integer. The pinned native parser reports
        # integer overflow when it lazily opens this detached array.
        bodies[4] = b"[9223372036854775808]"
    bodies[3] += b" >>"

    order = (2, 6, 3, 1, *range(7, len(bodies) + 1), 5, 4) if full else tuple(bodies)
    source = bytearray((b"%PDF-1.7" if full else b"%PDF-1.4") + header_eol)
    if full:
        source.extend(b"%\x80\x81\x82\x83" + header_eol)
    offsets = {}
    for number in order:
        offsets[number] = len(source)
        source.extend(f"{number} 0 obj\n".encode("ascii") + bodies[number] + b"\nendobj\n")

    count = len(bodies)
    xref = len(source)
    source.extend(f"xref\n0 {count + 1}\n0000000000 65535 f \n".encode("ascii"))
    for number in bodies:
        source.extend(f"{offsets[number]:010d} 00000 n \n".encode("ascii"))
    source.extend(f"trailer\n<< /Size {count + 1} /Root 1 0 R".encode("ascii"))
    if full:
        source.extend(rb" /Info 5 0 R /ID [<01AfF> (ID\000\377)]" if projected else
                      b" /Info 5 0 R /ID [<0123> (synthetic)]")
    source.extend(f" >>\nstartxref\n{xref}\n%%EOF\n".encode("ascii"))

    ordinal, documents = (1, 2) if full else (0, 1)
    streams = int(full) + int(projected)
    facts = bytearray(_PREFIX.pack(ordinal, documents, sha256(source).digest(), 1 << 16, count, 0, streams, 1))
    for number in bodies:
        facts.extend(_ID.pack(number << 16))
    if full:
        facts.extend(_STREAM.pack(4 << 16, 0, len(payload), len(payload), 0, 0, sha256(payload).digest()))
    if projected:
        facts.extend(_STREAM.pack(14 << 16, 0, 0, 0, 0, 0, sha256(b"").digest()))
    facts.extend(_PAGE.pack(3 << 16, *(BOX * 3), 0, 144, 144, streams, 0, 0))
    if full:
        facts.extend(_ID.pack(4 << 16))
    if projected:
        facts.extend(_ID.pack(14 << 16))
    header = _HEADER.pack(b"OCPDFIN\0", 1, 0, len(facts), len(source))
    result = _read_preflight(
        BytesIO(header + facts + source), expected_ordinal=ordinal,
        expected_document_count=documents, remaining=FrameBudget(),
    )
    if isinstance(result, str):
        raise QualificationFailure("Synthetic native layout preflight failed.")
    return result


def kind(value):
    if isinstance(value, dict):
        return "dictionary"
    if isinstance(value, list):
        return "array"
    if isinstance(value, _PdfString):
        return "string"
    if isinstance(value, bytes):
        if value == b"null":
            return "null_value"
        if value in (b"true", b"false"):
            return "boolean"
        if value.startswith(b"/"):
            return "name"
        return "real" if b"." in value else "integer"
    raise QualificationFailure("Unsupported synthetic top-level layout value.")


def byte_view(octets):
    return [
        "    {",
        *(
            '        "' + "".join(f"\\x{byte:02x}" for byte in octets[start:start + 24]) + '"'
            for start in range(0, len(octets), 24)
        ),
        f"        , {len(octets)}",
        "    },",
    ]


def fixture(name, preflight):
    frame = preflight.frame
    body, xref, footer = preflight.body_offset, preflight.xref_offset, preflight.footer_offset
    info = preflight.fields.get(b"/Info")
    if info is not None and not isinstance(info, _Reference):
        raise QualificationFailure("Unexpected synthetic trailer layout.")
    info_number = "std::nullopt" if info is None else str(info.number)
    id_present = "true" if b"/ID" in preflight.fields else "false"
    data = [
        f"Fixture const {name}{{",
        *byte_view(frame.source),
        "    {",
        f"        {frame.ordinal}, {frame.document_count}, {len(frame.source)}, '{chr(frame.source[7])}',",
        f"        {body}, {xref}, {footer}, {frame.root}, {info_number}, {id_present},",
        "        {",
    ]
    lengths = {stream.object_number: stream.raw_length for stream in frame.streams}
    for number, offset in zip(frame.objects, preflight.offsets, strict=True):
        if number in preflight.payloads:
            value_kind = "stream"
            payload = f"ByteRange{{{preflight.payloads[number]}, {lengths[number]}}}"
        else:
            value_kind = kind(preflight.values[number])
            payload = "std::nullopt"
        data.append(f"            {{{number}, 0, {offset}, ObjectKind::{value_kind}, {payload}}},")
    projection = _project_preflight(preflight)
    if not isinstance(projection, bytes):
        raise QualificationFailure("Synthetic native value projection failed.")
    digest = ", ".join(f"0x{byte:02x}" for byte in sha256(frame.source).digest())
    data.extend(("        },", "    },", *byte_view(projection), f"    {{{digest}}},", "};", ""))
    return "\n".join(data)


def stage_fixtures(destination):
    fixtures = (
        ("basic", make_preflight()),
        ("complete", make_preflight(full=True)),
        ("lazy_warning", make_preflight(warning=True)),
        ("projected", make_preflight(full=True, projected=True)),
        ("agreement", make_preflight(full=True, projected=True, value_agreement=True)),
        ("referenced_null", make_preflight(full=True, projected=True, value_agreement=True, reference_to_null=True)),
        ("crlf_header", make_preflight(header_eol=b"\r\n")),
        ("crlf_binary_header", make_preflight(full=True, header_eol=b"\r\n")),
        ("marked_stream", make_preflight(full=True, stream_markers=True)),
    )
    destination.write_text("\n".join(fixture(name, preflight) for name, preflight in fixtures), encoding="ascii")
