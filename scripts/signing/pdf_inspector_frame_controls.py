# SPDX-License-Identifier: AGPL-3.0-or-later
"""Exact T94 synthetic fixture and decoder rejection controls for T74."""

from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import BytesIO, StringIO
from logging import getLogger
import re
from unittest.mock import DEFAULT, patch
from zlib import compress

import pikepdf

from pdf_inspector_agreement import inspect_frame
from pdf_inspector_frame import Frame, FrameBudget, Page, Stream, read_frame


_DRAWING = b"q 1 0 0 1 0 0 cm /Im Do Q\n"


class ShortReads(BytesIO):
    def readinto(self, target):
        return super().readinto(target[:7])


class BrokenChannel(BytesIO):
    def readinto(self, target):
        raise OSError("private synthetic channel failure")


def decode(channel, ordinal, *, count=2, budget=FrameBudget()):
    return read_frame(
        channel, expected_ordinal=ordinal, expected_document_count=count, remaining=budget,
    )


def check_expected(frame, ordinal, require):
    text = b"BT /F1 12 Tf (Synthetic) Tj ET\n"
    image_digest = sha256(b"\xff\x00\x80").digest()
    source_offset = (565, 245)[ordinal]
    source = frame[source_offset:]
    budget = FrameBudget()
    if ordinal == 0:
        media = (-1, -5_000_000, 400_000_000, 300_000_000)
        crop = (-1_000_000, 10_000_001, 300_500_000, 260_000_000)
        visible = (-1, 10_000_001, 300_500_000, 260_000_000)
        fonts = ((1, 4, 2), (3, 0, 1))
        images = ((0, 5), (2, 5))
        pages = (
            Page(8, media, crop, visible, 90, 500, 602, (7, 6, 7), fonts, images),
            Page(3, media, media, media, 0, 801, 610, (6,), fonts, images),
        )
        streams = (
            Stream(5, 1, 3, 3, 1, 1, image_digest),
            Stream(6, 0, len(compress(text)), len(text), 0, 0, sha256(text).digest()),
            Stream(7, 0, len(_DRAWING), len(_DRAWING), 0, 0, sha256(_DRAWING).digest()),
        )
        names, objects = (b"Alias", b"F1", b"Im", b"\xff"), tuple(range(1, 11))
        usage = (len(source), 2, 789_610, 3, 29 + len(compress(text)), 60, 1, 4, 4, 114, 8)
    else:
        box = (0, 0, 20_000_000, 20_000_000)
        pages = (Page(3, box, box, box, 0, 40, 40, (), (), ()),)
        streams = (Stream(4, 1, 3, 3, 1, 1, image_digest),)
        names, objects = (), (1, 2, 3, 4)
        usage = (len(source), 1, 1600, 1, 3, 3, 1, 0, 0, 0, 0)
    remaining = FrameBudget(*(cap - used for cap, used in zip(budget, usage, strict=True)))
    expected = Frame(
        ordinal, 2, sha256(source).digest(), 1, objects, names, streams, pages, source, remaining,
    )
    require(source.startswith(b"%PDF-1.7\n") and source.endswith(b"%%EOF"), "frame_source")
    require(decode(ShortReads(frame), ordinal) == expected, "frame_facts")

    invalid = "invalid_pdf_inspector_frame"
    for dimension, used in zip(budget._fields, usage, strict=True):
        if used:
            reduced = budget._replace(**{dimension: used - 1})
            require(decode(BytesIO(frame), ordinal, budget=reduced) == invalid, "frame_budget")


def put(frame, offset, value, size=2):
    return frame[:offset] + value.to_bytes(size, "big") + frame[offset + size:]


def malformed_first(frame):
    # Fixture wire offsets are intentional and independent of the decoder implementation.
    name = 108
    stream = 126
    page = 273
    content = page + 112
    font = content + 12
    image = font + 14
    second_page = image + 12
    second_font = second_page + 112 + 4
    for offset, value, size in (
        (0, 0, 1), (8, 2, 2), (10, 1, 2),           # header identity
        (12, 47, 4), (12, 0xffffffff, 4),          # facts bounds
        (16, 0, 4), (16, 8_388_609, 4),            # source bounds
        (20, 2, 2), (22, 0, 2), (22, 9, 2),       # slot and count
        (56, 0, 2), (56, 6, 2), (58, 1, 2),       # root identities
        (60, 0, 2), (60, 16_384, 2),               # object count
        (62, 32_769, 2), (64, 2049, 2), (66, 129, 2),
        (68, 2, 2), (70, 1, 2),                    # object sequence and generation
        (name, 0, 2), (name, 1025, 2), (name + 2, 0, 1), (name + 2, 255, 1),
        (stream, 7, 2), (stream + 2, 1, 2), (stream + 4, 2, 1),
        (stream + 5, 8_388_609, 4), (stream + 9, 16_777_217, 4),
        (stream + 9, 4, 4), (stream + 13, 4097, 2),  # RGB lengths and dimensions
        (stream + 49 + 13, 1, 2),                   # dimensions on a content stream
        (page, 5, 2), (second_page, 8, 2),           # stream used as page and duplicate page
        (page + 4, 1 << 62, 8), (page + 68, 0, 8),  # coordinate and intersection
        (page + 100, 45, 2), (page + 102, 501, 2),  # rotation and upright surface
        (page + 106, 8193, 2), (page + 108, 5, 2),  # variable record lengths
        (content, 5, 2), (content, 11, 2), (content + 2, 1, 2),
        (font, 4, 2), (font + 7, 1, 2), (font + 2, 6, 2),
        (font + 2, 3, 2), (font + 6, 0, 1), (second_font + 6, 1, 1),
        (image + 2, 6, 2), (image + 6, 0, 2),
    ):
        yield put(frame, offset, value, size)
    yield frame[:119] + b"\x00\x02F1" + frame[123:]  # duplicate decoded name
    yield put(put(frame, font + 7, 2), second_font + 7, 2)  # unused name
    yield put(frame, content + 4, 7) + b"\x00"  # trailing data


def check_frame_control(channel, ordinal, require):
    frame = channel.read(4097)
    require(0 < len(frame) <= 4096, "frame_fixture_size")
    check_expected(frame, ordinal, require)

    invalid = "invalid_pdf_inspector_frame"
    for cut in (0, 19, 20, 67, 107, len(frame) - 1):
        require(decode(ShortReads(frame[:cut]), ordinal) == invalid, "frame_truncation")
    changed = frame[:-1] + bytes([frame[-1] ^ 1])
    require(decode(BytesIO(changed), ordinal) == invalid, "frame_digest")
    require(decode(BytesIO(frame + frame), ordinal) == invalid, "frame_excess")
    require(decode(BytesIO(frame), 1 - ordinal) == invalid, "frame_slot")
    require(decode(BytesIO(frame), ordinal, count=3) == invalid, "frame_count")
    require(decode(BrokenChannel(), ordinal) == invalid, "frame_channel")
    if ordinal == 0:
        for invalid_frame in malformed_first(frame):
            require(decode(BytesIO(invalid_frame), ordinal) == invalid, "frame_invalid_facts")
    check_agreement(frame, ordinal, require)


def check_shared_resources(channel, require):
    frame = channel.read(524_289)
    require(0 < len(frame) <= 524_288, "shared_resource_fixture_size")
    decoded = decode(BytesIO(frame), 1)
    require(isinstance(decoded, Frame), "shared_resource_frame")
    diagnostics = StringIO()
    with redirect_stderr(diagnostics), redirect_stdout(diagnostics):
        actual = inspect_frame(
            BytesIO(frame), expected_ordinal=1, expected_document_count=2, remaining=FrameBudget(),
        )
        require(actual == decoded.remaining, "agreement_shared_resources")
    require(not diagnostics.getvalue(), "agreement_diagnostics")


def rebuilt_source(source, old, new):
    """Rewrite a small synthetic source and regenerate its classic xref."""
    body, trailer = source.split(b"\nxref\n", 1)
    body = (body + b"\n").replace(old, new, 1)
    offsets = sorted(
        (int(match[1]), match.start())
        for match in re.finditer(rb"(?m)^([1-9][0-9]*) 0 obj\n", body)
    )
    rows = b"".join(f"{offset:010d} 00000 n \n".encode() for _, offset in offsets)
    fields = trailer.split(b"trailer\n", 1)[1].split(b"startxref\n", 1)[0]
    return (
        body + f"xref\n0 {len(offsets) + 1}\n0000000000 65535 f \n".encode()
        + rows + b"trailer\n" + fields + f"startxref\n{len(body)}\n%%EOF".encode()
    )


def bind_source(frame, source):
    offset = 20 + int.from_bytes(frame[12:16], "big")
    return put(frame[:offset], 16, len(source), 4)[:24] + sha256(source).digest() + frame[56:offset] + source


def check_detached_values(channel, require):
    frame = channel.read(4097)
    require(0 < len(frame) <= 4096, "detached_fixture_size")
    decoded = decode(BytesIO(frame), 1)
    require(isinstance(decoded, Frame) and decoded.objects == (1, 2, 3, 4, 5, 6), "detached_frame")

    def inspect(candidate):
        return inspect_frame(
            BytesIO(candidate), expected_ordinal=1, expected_document_count=2, remaining=FrameBudget(),
        )

    diagnostics = StringIO()
    with redirect_stderr(diagnostics), redirect_stdout(diagnostics):
        with patch.object(pikepdf, "open", wraps=pikepdf.open) as native:
            require(inspect(frame) == decoded.remaining, "agreement_detached_nulls")
            require(
                native.call_count == 1 and native.call_args.kwargs.get("ignore_xref_streams") is True,
                "agreement_classic_open",
            )
        for old, new in (
            (b"\nnull\nendobj", b"\n6 0 R\nendobj"),
            (b"[null [null ", b"[null [5 0 R "),
            (b"[null [null ", b"[null [99 0 R "),
        ):
            source = rebuilt_source(decoded.source, old, new)
            require(source != decoded.source, "detached_reference_source")
            candidate = bind_source(frame, source)
            require(isinstance(decode(BytesIO(candidate), 1), Frame), "detached_reference_frame")
            require(inspect(candidate) == "pdf_inspector_unavailable", "agreement_detached_reference")
    require(not diagnostics.getvalue(), "agreement_diagnostics")


def check_preflight(frame, source, require):
    # These inert controls carry no secondary stream or incremental payload.
    trailer = b"/Root 1 0 R"
    candidates = [
        source.replace(trailer, trailer + b" " + fields, 1)
        for fields in (
            b"/XRefStm 0", b"/X#52efStm 0", b"/Prev 0", b"/Encrypt 1 0 R",
            b"/R#6fot 1 0 R", b"/Unknown null", b"/ID [1 0 R (synthetic)]",
        )
    ]
    candidates.extend((
        source.replace(b"0000000000 65535 f ", b"0000000000 00000 f ", 1),
        source.replace(b"trailer\n", b"trailer\n<< >>\n", 1),
        rebuilt_source(source, b"/Type /Catalog", b"/Type /XR#65f"),
        rebuilt_source(source, b"/Type /Catalog", b"/Type /ObjStm"),
    ))
    with patch.object(pikepdf, "open") as native:
        for altered in candidates:
            require(altered != source, "preflight_source")
            candidate = bind_source(frame, altered)
            require(isinstance(decode(BytesIO(candidate), 1), Frame), "preflight_frame")
            outcome = inspect_frame(
                BytesIO(candidate), expected_ordinal=1, expected_document_count=2, remaining=FrameBudget(),
            )
            require(outcome == "pdf_inspector_unavailable" and not native.called, "agreement_preflight")


def check_native_warning(frame, source, inspect, require):
    # An unmatched array close warns during content parsing. Keep the stream
    # length, object offsets and all other frame facts valid.
    drawing = _DRAWING.replace(b"Q\n", b"]\n")
    source = source.replace(_DRAWING, drawing, 1)
    frame = frame.replace(sha256(_DRAWING).digest(), sha256(drawing).digest(), 1)
    candidate = bind_source(frame, source)

    native_check = pikepdf.Pdf.check_pdf_syntax
    warned = False

    def check_syntax(pdf):
        nonlocal warned
        problems = native_check(pdf)
        warned = bool(problems) and all(problem.startswith("WARNING: ") for problem in problems)
        return problems

    logger = getLogger("pikepdf._core")
    with (
        patch.object(pikepdf.Pdf, "check_pdf_syntax", check_syntax),
        patch.multiple(logger, warning=DEFAULT, error=DEFAULT) as diagnostics,
    ):
        outcome = inspect(BytesIO(candidate))
    require(warned, "agreement_native_warning")
    require(outcome == "pdf_inspector_unavailable", "agreement_warning_denial")
    require(not any(mock.called for mock in diagnostics.values()), "agreement_warning_diagnostics")


def check_agreement(frame, ordinal, require):
    def inspect(channel, budget=FrameBudget()):
        return inspect_frame(
            channel, expected_ordinal=ordinal, expected_document_count=2, remaining=budget,
        )

    decoded = decode(BytesIO(frame), ordinal)
    diagnostics = StringIO()
    with redirect_stderr(diagnostics), redirect_stdout(diagnostics):
        require(inspect(ShortReads(frame)) == decoded.remaining, "agreement_positive")
        denied = "pdf_inspector_unavailable"
        for candidate in (frame[:-1], frame + b"\0", put(frame, 16, 8_388_609, 4), frame[:-1] + b"X"):
            require(inspect(BytesIO(candidate)) == denied, "agreement_transport")
        require(inspect(BrokenChannel()) == denied, "agreement_channel")
        require(inspect(BytesIO(frame), FrameBudget(pages=0)) == denied, "agreement_set_budget")

        source = decoded.source
        variants = [
            bind_source(frame, source + b"\nsynthetic trailing text"),
            bind_source(frame, rebuilt_source(source, b"/Type /Catalog", b"/Type /Catalog /Type /Catalog")),
            bind_source(frame, rebuilt_source(source, b"/Type /Catalog", b"/Type /Catalog /OpenAction 3 0 R")),
            bind_source(frame, rebuilt_source(source, b"\xff\x00\x80", b"\xff\x01\x80")),
            bind_source(frame, rebuilt_source(source, b"\nendobj", b"\nendobj\nstartxref\n0\n%%EOF")),
        ]
        xref = int(source.split(b"startxref\n")[1].splitlines()[0])
        revision = (
            source + b"\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size "
            + str(len(decoded.objects) + 1).encode() + b" /Root 1 0 R /Prev "
            + str(xref).encode() + b" >>\nstartxref\n" + str(len(source) + 1).encode() + b"\n%%EOF"
        )
        variants.append(bind_source(frame, revision))
        if ordinal == 0:
            check_native_warning(frame, source, inspect, require)
            variants.extend((
                put(frame, 56, 10),                              # root
                put(frame, 125, 254, 1),                         # exact decoded name byte
                put(frame, 143, frame[143] ^ 1, 1),                # shadow-independent image digest
                put(frame, 273 + 100, 270),                        # upright geometry with same dimensions
                put(frame, 273 + 112 + 8, 6),                      # repeated contents
                put(frame, 273 + 112 + 12 + 13, 3, 1),             # inline base font
                put(frame, 110, ord("B"), 1),                     # image alias
                bind_source(frame, rebuilt_source(source, b"[8 0 R 3 0 R]", b"[3 0 R 8 0 R]")),
            ))
        else:
            check_preflight(frame, source, require)
            variants.extend((
                put(frame, 84 + 17, frame[84 + 17] ^ 1, 1),      # shadowed image digest
                bind_source(frame, rebuilt_source(source, b"/Hidden 4 0 R", b"/Hidden 3 0 R")),
            ))
            for old, new in (
                (b"/MediaBox [40000 0 0 20]", b"/MediaBox /Synthetic"),
                (b"/CropBox [0 0 20.0000001 20]", b"/CropBox [0 0 (20) 20]"),
            ):
                candidate = bind_source(frame, rebuilt_source(source, old, new))
                require(isinstance(decode(BytesIO(candidate), ordinal), Frame), "shadowed_box_frame")
                require(inspect(BytesIO(candidate)) == denied, "agreement_shadowed_box")
        for candidate in variants:
            require(isinstance(decode(BytesIO(candidate), ordinal), Frame), "agreement_canonical_control")
            require(inspect(BytesIO(candidate)) == denied, "agreement_disagreement")
    require(not diagnostics.getvalue(), "agreement_diagnostics")
