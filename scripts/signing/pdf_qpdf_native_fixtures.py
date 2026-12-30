# SPDX-License-Identifier: AGPL-3.0-or-later
"""Compile fixed synthetic T99, T139 and T149 evidence into the test probe."""

from dataclasses import replace
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import os
from select import select
import signal
import subprocess
import sys
from time import monotonic

from pdf_inspector_qualification import QualificationFailure, disable_network
from pdf_qpdf_native_sandbox import client_command
from pdf_qpdf_native_syntax_fixtures import classic_pdf

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/worker/src/signing"))
from pdf_inspector_frame import (
    FrameBudget, _FONT, _HEADER, _ID, _IMAGE, _NAME_LENGTH, _PAGE, _PREFIX, _STREAM, read_frame,
)
from pdf_inspector_preflight import _PdfString, _Reference, _read_preflight
from pdf_inspector_projection import _VALUE_WORK, _Writer, _project_preflight, _write_projection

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


def initializer(values):
    return "{" + ", ".join(map(str, values)) + "}"


def cpp_octets(octets):
    return '"' + "".join(f"\\x{byte:02x}" for byte in octets) + '"'


def cpp_digest(digest):
    return initializer(f"0x{byte:02x}" for byte in digest)


def admitted_input(control, node, work):
    script = Path(__file__).with_name("pdf-inspector-fixtures.mjs")
    limit = 64 * 1024  # The fixed controls each fit in a few KiB.
    deadline = monotonic() + 20
    failure = "Synthetic admitted frame generation failed."
    try:
        with subprocess.Popen(
            client_command([node, script, str(control)], limit), cwd=work,
            env={"PATH": "/usr/bin:/bin", "HOME": str(work), "LC_ALL": "C"},
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            start_new_session=True, preexec_fn=disable_network,
        ) as child:
            data = bytearray()
            try:
                fd = child.stdout.fileno()
                while len(data) < limit:
                    left = deadline - monotonic()
                    if left <= 0 or not select([fd], [], [], left)[0]:
                        raise QualificationFailure(failure)
                    chunk = os.read(fd, min(4096, limit - len(data)))
                    if not chunk:
                        break
                    data.extend(chunk)
                if not 0 < len(data) < limit or child.wait(timeout=max(0, deadline - monotonic())):
                    raise QualificationFailure(failure)
            finally:
                if child.poll() is None:
                    os.killpg(child.pid, signal.SIGKILL)
                    child.wait()
    except (OSError, subprocess.SubprocessError) as error:
        raise QualificationFailure(failure) from error
    return bytes(data)


def stage_admitted_set(node, work):
    wire_set = BytesIO(admitted_input("native-set", node, work))
    remaining = FrameBudget()
    controls = []
    for ordinal in range(2):
        header = wire_set.read(40)
        if len(header) != 40:
            raise QualificationFailure("Synthetic native set expectation missing.")
        wire_size = int.from_bytes(header[:4], "big")
        source_size = int.from_bytes(header[4:8], "big")
        digest = header[8:]
        wire = wire_set.read(wire_size)
        if wire_size != len(wire):
            raise QualificationFailure("Synthetic native set frame missing.")
        preflight = _read_preflight(
            BytesIO(wire), expected_ordinal=ordinal, expected_document_count=2, remaining=remaining,
        )
        projection = _project_preflight(preflight)
        if not isinstance(projection, bytes):
            raise QualificationFailure("Synthetic native set preflight or projection failed.")
        frame = preflight.frame
        if source_size != len(frame.source) or digest != frame.source_digest:
            raise QualificationFailure("Synthetic native set expectation disagreed with admission.")
        controls.append(decoded_fixture(f"set_slot_{ordinal}", frame, projection, wire, preflight, remaining))
        controls.append(
            f"NativeSetSlot const set_expected_{ordinal}{{{ordinal}, {source_size}, {cpp_digest(digest)}}};",
        )
        remaining = frame.remaining
    if wire_set.read(1):
        raise QualificationFailure("Synthetic native set contains extra data.")
    return controls


def decoded_fixture(name, frame, projection, wire, preflight, entering):
    digest = cpp_digest(frame.source_digest)
    body = [
        f"FrameFixture const {name}{{",
        *byte_view(wire), *byte_view(projection), *byte_view(frame.source),
        "    {",
        f"        {frame.ordinal}, {frame.document_count}, {digest}, {frame.root},",
        f"        {initializer(frame.objects)},",
        f"        {initializer(map(cpp_octets, frame.names))},",
        "        {",
    ]
    for stream in frame.streams:
        role = "rgb" if stream.role else "contents"
        fields = [
            stream.object_number, f"StreamRole::{role}", stream.raw_length, stream.decoded_length,
            stream.width, stream.height, cpp_digest(stream.digest),
        ]
        body.append(f"            {initializer(fields)},")
    body.extend(("        },", "        {"))
    for page in frame.pages:
        fonts = (
            initializer((name, object_number, f"static_cast<BaseFont>({base})"))
            for name, object_number, base in page.fonts
        )
        fields = [
            page.object_number, initializer(page.media), initializer(page.crop), initializer(page.visible),
            page.rotation, page.pixel_width, page.pixel_height, initializer(page.contents),
            initializer(fonts), initializer(map(initializer, page.images)),
        ]
        body.append(f"            {initializer(fields)},")
    measure = _Writer()
    _write_projection(measure, preflight, 0)
    projection_usage = (
        len(frame.source), len(projection), len(frame.objects), len(frame.streams),
        sum(stream.raw_length for stream in frame.streams), _VALUE_WORK - measure.remaining,
    )
    body.extend((
        "        },", f"        {initializer(frame.remaining)},", "    },",
        f"    {initializer(a - b for a, b in zip(entering, frame.remaining, strict=True))},",
        f"    {initializer(projection_usage)},", "};", "",
    ))
    return "\n".join(body)


def frame_mutations(wire, frame, remaining):
    names = _HEADER.size + _PREFIX.size + _ID.size * len(frame.objects)
    streams = names + sum(2 + len(name) for name in frame.names)
    page = streams + _STREAM.size * len(frame.streams)
    font = page + _PAGE.size + _ID.size * len(frame.pages[0].contents)
    image = font + 7 * len(frame.pages[0].fonts)
    mutations = (
        (0, 1, b"X"),                         # Magic.
        (9, 1, b"\x02"),                      # Version.
        (11, 1, b"\x01"),                     # Reserved.
        (12, 1, b"\xff"),                     # Facts length.
        (16, 1, b"\xff"),                     # Source length.
        (21, 1, b"\x01"),                     # Crossed slot.
        (23, 1, b"\x03"),                     # Count.
        (24, 1, bytes([wire[24] ^ 1])),        # Source digest.
        (59, 1, b"\x01"),                     # Root generation.
        (60, 2, b"\x00\x00"),                 # No objects.
        (66, 2, b"\x00\x00"),                 # No pages.
        (71, 1, b"\x01"),                     # Object generation.
        (73, 1, b"\x01"),                     # Duplicated object.
        (names, 2, b"\x00\x00"),              # Empty name.
        (names + 2, 1, b"\x00"),               # Zero name octet.
        (names + 2, 1, b"\xff"),               # Unsigned name order.
        (streams + 4, 1, b"\x02"),             # Stream role.
        (streams + 5, 4, b"\x00" * 4),         # Missing raw data.
        (streams + 9, 4, b"\xff" * 4),         # Excess decoded length.
        (streams + 14, 1, b"\x02"),            # RGB dimensions / decoded length.
        (page + 1, 1, b"\x05"),                # Page identity is a stream.
        (page + 4, 8, b"\x7f" + b"\xff" * 7), # Coordinate range.
        (page + 4 + 64 + 7, 1, bytes([wire[page + 75] ^ 1])),  # Exact intersection.
        (page + 101, 1, b"\x01"),              # Rotation.
        (page + 103, 1, bytes([wire[page + 103] ^ 1])),        # Upright pixel width.
        (page + _PAGE.size + 1, 1, b"\x05"),   # Content references RGB.
        (font + 6, 1, b"\x00"),                # Font enum.
        (image + 3, 1, b"\x06"),               # Image references contents.
        (len(wire) - 1, 1, b""),               # Truncated source.
        (len(wire), 0, b"\x00"),               # Trailing input.
    )
    rows = []
    for offset, size, replacement in mutations:
        mutated = wire[:offset] + replacement + wire[offset + size:]
        result = read_frame(
            BytesIO(mutated), expected_ordinal=0, expected_document_count=2, remaining=remaining,
        )
        if result != "invalid_pdf_inspector_frame":
            raise QualificationFailure("Synthetic frame denial differed from the T99 oracle.")
        rows.append(
            f"    {{{offset}, {size}, std::string_view({cpp_octets(replacement)}, {len(replacement)})}},"
        )
    return "FramePatch const malformed[] = {\n" + "\n".join(rows) + "\n};\n"


def changed_source_fixture(wire, preflight, remaining):
    frame = preflight.frame
    header = b"%PDF-1.7\n%"
    comment = b"\x80\x81\x82\x83\n"
    if not frame.source.startswith(header + comment):
        raise QualificationFailure("Synthetic PDF binary comment changed.")

    # One binary comment octet changes. The PDF length and all offsets are preserved.
    octet = len(header)
    source = frame.source[:octet] + b"\x84" + frame.source[octet + 1:]
    changed_wire = wire[:-len(frame.source)] + source
    scope = dict(
        expected_ordinal=frame.ordinal, expected_document_count=frame.document_count,
        remaining=remaining,
    )
    if read_frame(BytesIO(changed_wire), **scope) != "invalid_pdf_inspector_frame":
        raise QualificationFailure("Synthetic changed source was accepted by T99.")

    # With its own digest the alternate source must retain every layout and value fact.
    digest = sha256(source).digest()
    digest_start = _HEADER.size + 4  # The ordinal and document count are two bytes each.
    digest_end = digest_start + len(digest)
    rebound = changed_wire[:digest_start] + digest + changed_wire[digest_end:]
    alternate_frame = frame._replace(source=source, source_digest=digest)
    alternate = _read_preflight(BytesIO(rebound), **scope)
    if alternate != replace(preflight, frame=alternate_frame):
        raise QualificationFailure("Synthetic alternate source changed the preflight facts.")
    projection = _project_preflight(alternate)
    if not isinstance(projection, bytes):
        raise QualificationFailure("Synthetic alternate source projection failed.")
    return decoded_fixture("changed_source", alternate_frame, projection, rebound, alternate, remaining)


def crossed_frame_claims(wire, frame, remaining):
    stream = _HEADER.size + _PREFIX.size + _ID.size * len(frame.objects)
    claims = (
        (57, 1, b"\x02"),       # The root points to the Pages object.
        (stream + 1, 1, b"\x02"),  # An unused image claims a different identity.
        (stream + 8, 1, b"\x04"),  # Its claimed raw span is a byte too long.
    )
    rows = []
    for offset, size, replacement in claims:
        result = read_frame(
            BytesIO(wire[:offset] + replacement + wire[offset + size:]),
            expected_ordinal=1, expected_document_count=2, remaining=remaining,
        )
        if isinstance(result, str):
            raise QualificationFailure("A synthetic crossed claim did not reach the projection boundary.")
        rows.append(
            f"    {{{offset}, {size}, std::string_view({cpp_octets(replacement)}, {len(replacement)})}},"
        )
    return "FramePatch const crossed[] = {\n" + "\n".join(rows) + "\n};\n"


def stage_admitted_frames(destination, node, work):
    remaining = FrameBudget()
    controls = []
    for ordinal in range(2):
        wire = admitted_input(ordinal, node, work)
        preflight = _read_preflight(
            BytesIO(wire), expected_ordinal=ordinal, expected_document_count=2, remaining=remaining,
        )
        projection = _project_preflight(preflight)
        if not isinstance(projection, bytes):
            raise QualificationFailure("Synthetic admitted frame preflight or projection failed.")
        frame = preflight.frame
        controls.append(decoded_fixture(f"slot_{ordinal}", frame, projection, wire, preflight, remaining))
        if ordinal == 0:
            controls.append(frame_mutations(wire, frame, remaining))
            controls.append(changed_source_fixture(wire, preflight, remaining))
            for index, (before, after) in enumerate(zip(remaining, frame.remaining, strict=True)):
                budget = list(remaining)
                budget[index] = before - after - 1
                if read_frame(
                    BytesIO(wire), expected_ordinal=0, expected_document_count=2,
                    remaining=FrameBudget(*budget),
                ) != "invalid_pdf_inspector_frame":
                    raise QualificationFailure("Synthetic frame budget denial differed from the T99 oracle.")
        else:
            controls.append(crossed_frame_claims(wire, frame, remaining))
        remaining = frame.remaining
    controls.extend(stage_admitted_set(node, work))
    destination.write_text("\n".join(controls), encoding="ascii")


def page_frame(bodies, pages, *, streams=(), bindings=None, contents=None, ordinal=0, document_count=1):
    """Build independent synthetic claims and run the actual T139 and T149 readers."""
    source = classic_pdf(bodies)
    digest = sha256(source).digest()
    bindings = {} if bindings is None else bindings
    contents = {} if contents is None else contents
    names = sorted({name for fonts, images in bindings.values() for name in fonts.keys() | images.keys()})
    indices = {name: i for i, name in enumerate(names)}
    facts = bytearray(_PREFIX.pack(
        ordinal, document_count, digest, 1 << 16, len(bodies), len(names), len(streams), len(pages),
    ))
    for number in range(1, 1 + len(bodies)):
        facts.extend(_ID.pack(number << 16))
    for name in names:
        facts.extend(_NAME_LENGTH.pack(len(name)) + name)
    for record in streams:
        facts.extend(_STREAM.pack(*record))
    for number, media, crop, visible, rotation, width, height in pages:
        fonts, images = bindings.get(number, ({}, {}))
        ordered = contents.get(number, ())
        facts.extend(_PAGE.pack(
            number << 16, *media, *crop, *visible, rotation, width, height, len(ordered), len(fonts), len(images),
        ))
        for identity in ordered:
            facts.extend(_ID.pack(identity << 16))
        for name, (identity, font) in sorted(fonts.items()):
            facts.extend(_FONT.pack(indices[name], identity << 16, font))
        for name, identity in sorted(images.items()):
            facts.extend(_IMAGE.pack(indices[name], identity << 16))
    wire = _HEADER.pack(b"OCPDFIN\0", 1, 0, len(facts), len(source)) + facts + source
    remaining = FrameBudget()
    preflight = _read_preflight(
        BytesIO(wire), expected_ordinal=ordinal, expected_document_count=document_count, remaining=remaining,
    )
    projection = _project_preflight(preflight)
    if not isinstance(projection, bytes):
        raise QualificationFailure("Synthetic page fixture preflight or projection failed.")
    return preflight, projection, wire


def page_row(number):
    return (number, BOX, BOX, BOX, 0, 144, 144)


def full_tree(nodes):
    # 128 leaves under direct Kids arrays and 128 short, distributed chains.
    # Spread branching across a single parent so no depth budget hides the
    # independent 1,024-node boundary. Number the leaves in reverse order.
    leaves = 128
    branches = nodes - 1 - leaves
    bodies = [None] * (nodes + 1)
    bodies[0] = "<< /Type /Catalog /Pages 2 0 R >>"
    first_branch = 3 + leaves
    cursor = first_branch
    kids = []
    for i in range(leaves, 0, -1):
        leaf = i + 2
        length = branches // leaves + (i <= branches % leaves)
        kids.append(f"{cursor if length else leaf} 0 R")
        parent = 2
        for j in range(length):
            child = leaf if j == length - 1 else cursor + 1
            bodies[cursor - 1] = f"<< /Type /Pages /Parent {parent} 0 R /Kids [{child} 0 R] /Count 1 >>"
            parent = cursor
            cursor += 1
        bodies[leaf - 1] = f"<< /Type /Page /Parent {parent} 0 R >>"
    bodies[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {leaves} /MediaBox [0 0 72 72] /Resources << >> >>"
    return bodies, [page_row(number) for number in range(leaves + 2, 2, -1)]


def deep_tree(levels):
    leaf = levels + 1
    bodies = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 72 72] /Resources << >> >>",
    ]
    for number in range(3, leaf):
        bodies.append(f"<< /Type /Pages /Parent {number - 1} 0 R /Kids [{number + 1} 0 R] /Count 1 >>")
    bodies.append(f"<< /Type /Page /Parent {leaf - 1} 0 R >>")
    return bodies, [page_row(leaf)]


def page_controls():
    catalog = "<< /Type /Catalog /Pages 2 0 R >>"
    branch = "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 72 72] /Resources << >> >>"
    leaf = "<< /Type /Page /Parent 2 0 R >>"
    row = page_row(3)
    # The leaf overrides all three geometry declarations. Its media reaches
    # the inclusive negative coordinate limit, and crop intersection keeps a
    # one-millionth origin and two independently rounded fractional extents.
    media = (-32_768_000_000, -1_500_000, -32_740_000_000, 2_500_001)
    crop = (-32_768_000_000, -1_400_001, -32_750_499_999, 4_000_000)
    visible = (crop[0], crop[1], crop[2], media[3])
    geometry = [
        catalog,
        "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 72 72] /CropBox [0 0 20 20] /Rotate -3600 /Resources << >> >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox 4 0 R /CropBox [-32768 -1.40000100 -32750.499999 4.] /Rotate 5 0 R /Resources 6 0 R /UserUnit +1 >>",
        "[-32768.000000000 -1.5 -32740 +2.500001]",
        "-3510",
        "<< >>",
    ]
    geometry_row = (3, media, crop, visible, 90, 8, 36)
    yield "declared", geometry, [geometry_row], True

    # Inherit the explicit crop and rotation across an intermediate Pages node.
    # The media clips the lower edge, and each visible extent rounds up before
    # the 270-degree rotation swaps the 144-DPI dimensions.
    inherited_crop = (1_250_001, -250_001, 21_500_002, 3_500_001)
    inherited_visible = (1_250_001, 0, 21_500_002, 3_500_001)
    yield "inherited_geometry", [
        catalog,
        branch,
        "<< /Type /Pages /Parent 2 0 R /Kids [4 0 R] /Count 1 /CropBox 6 0 R /Rotate -90 >>",
        "<< /Type /Pages /Parent 3 0 R /Kids [5 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 4 0 R >>",
        "[1.250001 -0.250001 21.500002 3.500001]",
    ], [(5, BOX, inherited_crop, inherited_visible, 270, 8, 41)], True

    # Shift only an unclipped MediaBox edge, and then only an unclipped
    # CropBox edge. Both forged projections still pass T164's math.
    yield "media_claim", geometry, [(3, (*media[:2], media[2] + 1, media[3]),
                                    crop, visible, 90, 8, 36)], False
    yield "crop_claim", geometry, [(3, media, (*crop[:3], crop[3] + 1),
                                   visible, 90, 8, 36)], False
    yield "origin_claim", [catalog, branch, leaf], [
        (3, (1, 0, 72_000_001, 72_000_000), (1, 0, 72_000_001, 72_000_000),
         (1, 0, 72_000_001, 72_000_000), 0, 144, 144),
    ], False
    yield "rotation_claim", [catalog, branch, leaf], [(3, BOX, BOX, BOX, 180, 144, 144)], False
    yield "order_claim", [
        catalog, branch.replace("[3 0 R] /Count 1", "[4 0 R 3 0 R] /Count 2"), leaf, leaf,
    ], [row, page_row(4)], False
    yield "order_clean", [
        catalog, branch.replace("[3 0 R] /Count 1", "[4 0 R 3 0 R] /Count 2"), leaf, leaf,
    ], [page_row(4), row], True

    for name, source in (
        ("unknown_catalog", [catalog.replace(">>", "/Unknown null >>"), branch, leaf]),
        ("unknown_leaf", [catalog, branch, leaf.replace(">>", "/Count 1 >>")]),
        ("unknown_branch", [catalog, branch.replace(" /Count", " /Contents [] /Count"), leaf]),
        ("root_parent", [catalog, branch.replace(" /Kids", " /Parent 2 0 R /Kids"), leaf]),
        ("wrong_parent", [catalog, branch, leaf.replace("2 0 R", "1 0 R")]),
        ("direct_kid", [catalog, branch.replace("3 0 R]", leaf + "]"), leaf]),
        ("indirect_kids", [catalog, branch.replace("[3 0 R]", "4 0 R"), leaf, "[3 0 R]"]),
        ("wrong_count", [catalog, branch.replace("/Count 1", "/Count 2"), leaf]),
        ("declared_null", [catalog, branch, leaf.replace(">>", "/CropBox null >>")]),
        ("bad_unit", [catalog, branch, leaf.replace(">>", "/UserUnit 1.0 >>")]),
        ("outside_tree", [catalog, branch, leaf, leaf]),
        ("nested_page", [catalog, branch, leaf, "[" + leaf + "]"]),
        ("foreign_page_link", [catalog, branch, leaf, "[3 0 R]"]),
        ("resource_role", [catalog, branch, leaf.replace(">>", "/Resources 3 0 R >>")]),
        ("resource_catalog", [catalog, branch, leaf.replace(">>", "/Resources 1 0 R >>")]),
        ("precise_but_disjoint", [catalog, branch, leaf.replace(">>", "/CropBox [72 0 74 2] >>")]),
        ("incompatible_coordinate", [catalog, branch, leaf.replace(">>", "/MediaBox [0 0 72 4 0 R] >>"), "72"]),
        ("late_resource_warning", [catalog, branch.replace(" /Resources << >>", ""), leaf]),
        ("cycle", [catalog, branch.replace("[3 0 R]", "[4 0 R]"), leaf,
                   "<< /Type /Pages /Parent 2 0 R /Count 1 /Kids [4 0 R] >>"]),
    ):
        yield name, source, [row], False

    yield "duplicate_child", [
        catalog, branch.replace("[3 0 R] /Count 1", "[3 0 R 3 0 R] /Count 2"), leaf, "0",
    ], [row, page_row(4)], False
    for name, replacement in (
        ("shadow_order", "/MediaBox [0 72 72 0]"),
        ("shadow_range", "/MediaBox [-32768.000001 0 72 72]"),
        ("shadow_precision", "/MediaBox [0 0 72.000000000000000000001 72]"),
        ("shadow_rotation", "/MediaBox [0 0 72 72] /Rotate 3601"),
        ("shadow_rotation_type", "/MediaBox [0 0 72 72] /Rotate 90.0"),
    ):
        overridden = geometry[:]
        overridden[1] = overridden[1].replace("/MediaBox [0 0 72 72]", replacement).replace(
            " /Rotate -3600", "",
        )
        yield name, overridden, [geometry_row], False

    for name, (bodies, pages), allowed in (
        ("depth_limit", deep_tree(32), True),
        ("depth_excess", deep_tree(33), False),
        ("node_limit", full_tree(1024), True),
        ("node_excess", full_tree(1025), False),
    ):
        yield name, bodies, pages, allowed


def stage_page_frames(destination):
    cases = []
    names = []
    for name, bodies, pages, allow in page_controls():
        preflight, projection, wire = page_frame(bodies, pages)
        cases.append(decoded_fixture(name, preflight.frame, projection, wire, preflight, FrameBudget()))
        names.append(f"    {{&{name}, {str(allow).lower()}}},")
    cases.extend(("PageControl const page_controls[] = {", *names, "};", ""))
    destination.write_text("\n".join(cases), encoding="ascii")
