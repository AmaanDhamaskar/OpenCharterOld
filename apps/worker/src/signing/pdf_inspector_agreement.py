# SPDX-License-Identifier: AGPL-3.0-or-later
"""Private agreement gate for the qualified offline pikepdf runtime."""

from decimal import Decimal
from hashlib import sha256
from io import BytesIO
import re
from typing import BinaryIO
import warnings
from zlib import decompressobj

import pikepdf
from pikepdf import Array, Dictionary, Name, Stream as PdfStream, String, unbox

from pdf_inspector_frame import Frame, FrameBudget, read_frame


_FAILURE = "pdf_inspector_unavailable"
_SPACE = b" \t\r\n"
_EOL = rb"(?:\r\n|\n|\r)"
_HEADER = re.compile(rb"%PDF-1\.[4-7]" + _EOL + rb"(?:%[\x80-\xff]{4,31}" + _EOL + rb")?")
_FOOTER = re.compile(rb"[\r\n]startxref" + _EOL + rb"(0|[1-9][0-9]{0,15})" + _EOL + rb"%%EOF(?:" + _EOL + rb")?\Z")
_INHERITED = ("/MediaBox", "/CropBox", "/Rotate", "/Resources")
_STREAM_KEYS = ("/Length", "/Filter")
_BASE_FONTS = {"/Courier": 1, "/Helvetica": 2, "/Times-Roman": 3}
_INFO = "/Title /Author /Subject /Keywords /Creator /Producer /CreationDate /ModDate".split()


class _Disagreement(Exception):
    pass


def _require(condition):
    if not condition:
        raise _Disagreement


def _integer(value):
    number = unbox(value)
    _require(type(number) is int)
    return number


def _name(value, *allowed):
    _require(isinstance(value, Name))
    for choice in allowed:
        if value == choice:
            return choice
    raise _Disagreement


def _entries(value, allowed=None, *, stream=False):
    _require(isinstance(value, PdfStream if stream else Dictionary))
    entries = dict(value.items())
    _require(len(entries) <= 4096 and (allowed is None or entries.keys() <= set(allowed)))
    return entries


def _array(value, limit=4096):
    _require(isinstance(value, Array) and len(value) <= limit)
    return value.as_list()


def _source_layout(frame):
    source = frame.source
    header = _HEADER.match(source)
    footer = _FOOTER.search(source, max(0, len(source) - 45))
    _require(header is not None and footer is not None)
    xref = int(footer[1])
    _require(header.end() < xref < footer.start() and source[xref - 1] in b"\r\n")
    _require(source[xref:xref + 5] in (b"xref\n", b"xref\r"))
    return header.end(), xref, footer.start()


# Token scanning is only for the serialized envelope. Qpdf interprets values.
_TOKEN = re.compile(
    rb"%[^\r\n]*|/[^\x00\t\n\f\r ()<>\[\]/%]*|<<|>>|<[0-9a-fA-F\x00\t\n\f\r ]*>"
    rb"|[()]|[^\x00\t\n\f\r ()<>\[\]/%]+"
)
_STRING_TOKEN = re.compile(rb"\\[\s\S]|[()]")
_STREAM_EOL = re.compile(rb"\r?\n")
_XREF_SECTION = re.compile(rb"(0|[1-9][0-9]{0,4}) ([1-9][0-9]{0,4})" + _EOL)
_XREF_ROW = re.compile(rb"([0-9]{10}) ([0-9]{5}) ([fn]) ?" + _EOL)
_XREF_GAP = re.compile(rb"(?:[ \t]*" + _EOL + rb")+")
_TRAILER = re.compile(rb"trailer" + _EOL)


def _next_token(source, start, end):
    while match := _TOKEN.search(source, start, end):
        token = match[0]
        start = match.end()
        if token == b"(":
            depth = 1
            while depth:
                closing = _STRING_TOKEN.search(source, start, end)
                _require(closing is not None)
                start = closing.end()
                depth += (closing[0] == b"(") - (closing[0] == b")")
            return b"string", start
        if not token.startswith(b"%"):
            return token, start
    raise _Disagreement


def _check_object(source, start, end, number, raw_length):
    marker = f"{number} 0 obj".encode("ascii")
    _require(start < end and source[start - 1] in b"\r\n")
    _require(source.startswith(marker, start, end) and source[start + len(marker)] in b"\r\n")
    position = start + len(marker)
    payload = None
    while True:
        token, position = _next_token(source, position, end)
        if token == b"stream":
            _require(raw_length is not None and payload is None)
            line = _STREAM_EOL.match(source, position, end)
            _require(line is not None)
            payload = line.end()
            line = _STREAM_EOL.match(source, payload + raw_length, end)
            _require(line is not None and source.startswith(b"endstream", line.end(), end))
            position = line.end() + len(b"endstream")
        elif token == b"endobj":
            _require(not source[position:end].strip(_SPACE))
            _require((payload is not None) == (raw_length is not None))
            return payload


def _check_xref(pdf, frame, body, xref, footer):
    source = frame.source
    native = {
        (number, generation): entry
        for (number, generation), entry in pdf.get_xref_table().items()
        if (number, generation, entry.type) != (0, 65535, 0)
    }
    _require(sorted(native) == [(number, 0) for number in frame.objects])
    cursor = re.compile(rb"xref" + _EOL).match(source, xref).end()
    offsets, index = [], 0
    while True:
        gap = _XREF_GAP.match(source, cursor, footer)
        if gap is not None:
            cursor = gap.end()
        trailer = _TRAILER.match(source, cursor, footer)
        if trailer is not None:
            break
        section = _XREF_SECTION.match(source, cursor, footer)
        _require(section is not None and int(section[1]) == index)
        count = int(section[2])
        _require(index + count <= len(frame.objects) + 1)
        cursor = section.end()
        for _ in range(count):
            row = _XREF_ROW.match(source, cursor, footer)
            _require(row is not None and row.end() - cursor == 20)
            offset = int(row[1])
            if index == 0:
                _require((offset, row[2], row[3]) == (0, b"65535", b"f"))
            else:
                entry = native[index, 0]
                _require((row[2], row[3], entry.type, entry.offset) == (b"00000", b"n", 1, offset))
                _require(body <= offset < xref)
                offsets.append((offset, index))
            index += 1
            cursor = row.end()
    _require(index == len(frame.objects) + 1)
    # This is the final trailer, with only whitespace before startxref.
    token, position = _next_token(source, trailer.end(), footer)
    _require(token == b"<<")
    depth = 1
    while depth:
        token, position = _next_token(source, position, footer)
        depth += (token == b"<<") - (token == b">>")
    _require(not source[position:footer].strip(_SPACE))

    offsets.sort()
    _require(not source[body:offsets[0][0]].strip(_SPACE))
    lengths = {stream.object_number: stream.raw_length for stream in frame.streams}
    payloads = {}
    for (start, number), (end, _) in zip(offsets, offsets[1:] + [(xref, 0)]):
        payload = _check_object(source, start, end, number, lengths.get(number))
        if payload is not None:
            payloads[number] = payload
    return payloads


def _box_values(value):
    items = _array(value, 4)
    _require(len(items) == 4)
    numbers = []
    for item in items:
        _require(item.objgen == (0, 0))
        number = unbox(item)
        _require(type(number) in (int, Decimal))
        numbers.append(number)
    return numbers


def _box(numbers):
    coordinates = []
    for number in numbers:
        _require(abs(number) <= 32_768)
        numerator, denominator = number.as_integer_ratio()
        coordinate, fraction = divmod(numerator * 1_000_000, denominator)
        _require(fraction == 0)
        coordinates.append(coordinate)
    left, bottom, right, top = coordinates
    _require(left < right and bottom < top)
    return tuple(coordinates)


class _Document:
    def __init__(self, frame):
        self.frame = frame
        self.objects = set(frame.objects)
        self.roles = {}
        self.tree = set()
        self.resources = {}
        self.proc_sets = set()
        self.name_maps = {}
        self.fonts = {}
        self.streams = {}
        self.pages = []
        self.work = 100_000

    def spend(self, units=1):
        self.work -= units
        _require(self.work >= 0)

    def claim(self, value, role, *, indirect=False, direct=False):
        self.spend()
        number, generation = value.objgen
        _require(generation == 0)
        if number:
            _require(not direct and number in self.objects)
            _require(self.roles.setdefault(number, role) == role)
        else:
            _require(not indirect)
        return number

    def read_font(self, value):
        number = self.claim(value, "font")
        if number in self.fonts:
            return number, self.fonts[number]
        entries = _entries(value, ("/Type", "/Subtype", "/Encoding", "/BaseFont"))
        if "/Type" in entries:
            _name(entries["/Type"], "/Font")
        _name(entries["/Subtype"], "/Type1")
        _name(entries["/Encoding"], "/WinAnsiEncoding")
        base = _name(entries["/BaseFont"], *_BASE_FONTS)
        for item in entries.values():
            self.claim(item, "name", direct=True)
        font = _BASE_FONTS[base]
        if number:
            self.fonts[number] = font
        return number, font

    def bind_stream(self, value, *, image=False):
        number = self.claim(value, "image" if image else "content", indirect=True)
        _require(isinstance(value, PdfStream))
        if number not in self.streams:
            self.streams[number] = (value, image)
        return number

    def check_proc_set(self, value):
        number = self.claim(value, "proc_set")
        if number in self.proc_sets:
            return
        for item in _array(value):
            self.claim(item, "name", direct=True)
            _name(item, "/PDF", "/Text", "/ImageB", "/ImageC", "/ImageI")
        if number:
            self.proc_sets.add(number)

    def read_name_map(self, value, role):
        number = self.claim(value, role)
        if number in self.name_maps:
            bindings = self.name_maps[number]
            # T61 charges each alias per distinct resource dictionary.
            self.spend(len(bindings))
            return bindings
        bindings = {}
        for key, item in _entries(value).items():
            # The pinned binding uses UTF-8 with surrogateescape on keys.
            key_bytes = key.encode("utf-8", "surrogateescape")
            _require(key_bytes.startswith(b"/") and 1 < len(key_bytes) <= 1025 and b"\0" not in key_bytes)
            bindings[key_bytes[1:]] = (
                self.read_font(item) if role == "font_names" else self.bind_stream(item, image=True)
            )
        if number:
            self.name_maps[number] = bindings
        return bindings

    def read_resources(self, value):
        number = self.claim(value, "resources")
        if number in self.resources:
            return self.resources[number]
        entries = _entries(value, ("/Font", "/XObject", "/ProcSet"))
        if "/ProcSet" in entries:
            self.check_proc_set(entries["/ProcSet"])
        maps = tuple(
            self.read_name_map(entries[key], role) if key in entries else {}
            for key, role in (("/Font", "font_names"), ("/XObject", "image_names"))
        )
        if number:
            self.resources[number] = maps
        return maps

    def read_contents(self, value):
        if isinstance(value, PdfStream):
            return (self.bind_stream(value),)
        self.claim(value, "contents")
        return tuple(self.bind_stream(item) for item in _array(value))

    def visit(self, value, parent, inherited, depth):
        number = self.claim(value, "page_node", indirect=True)
        _require(depth <= 32 and len(self.tree) < 1024 and number not in self.tree)
        self.tree.add(number)
        entries = _entries(value, (
            *_INHERITED, "/Type", "/Parent", "/Kids", "/Count", "/UserUnit", "/Contents",
        ))
        self.claim(entries["/Type"], "name", direct=True)
        kind = _name(entries["/Type"], "/Page", "/Pages")
        if parent is None:
            _require(kind == "/Pages" and "/Parent" not in entries)
        else:
            parent_ref = entries["/Parent"]
            _require(isinstance(parent_ref, Dictionary) and parent_ref.objgen == (parent, 0))
        effective = inherited.copy()
        for key in _INHERITED:
            if key not in entries:
                continue
            item = entries[key]
            if key == "/Resources":
                effective[key] = self.read_resources(item)
            elif key == "/Rotate":
                self.claim(item, "rotation")
                effective[key] = _integer(item)
            else:
                self.claim(item, "box")
                effective[key] = _box_values(item)

        if kind == "/Page":
            _require("/Count" not in entries and "/Kids" not in entries)
            if "/UserUnit" in entries:
                self.claim(entries["/UserUnit"], "integer", direct=True)
                _require(_integer(entries["/UserUnit"]) == 1)
            self.read_page(number, entries, effective)
            return

        _require("/Contents" not in entries and "/UserUnit" not in entries)
        self.claim(entries["/Count"], "integer", direct=True)
        self.claim(entries["/Kids"], "kids", direct=True)
        count = _integer(entries["/Count"])
        kids = _array(entries["/Kids"], 1024 - len(self.tree))
        before = len(self.pages)
        _require(0 < len(kids) <= count <= len(self.frame.pages) - before)
        for child in kids:
            self.visit(child, number, effective, depth + 1)
        _require(len(self.pages) - before == count)

    def read_page(self, number, entries, effective):
        projected = self.frame.pages
        _require(len(self.pages) < len(projected))
        expected = projected[len(self.pages)]
        media = _box(effective["/MediaBox"])
        crop = _box(effective["/CropBox"]) if "/CropBox" in effective else media
        visible = tuple(
            (max if i < 2 else min)(media[i], crop[i]) for i in range(4)
        )
        rotation = effective.get("/Rotate", 0)
        _require(abs(rotation) <= 3600 and rotation % 90 == 0)
        rotation %= 360
        width, height = ((visible[i + 2] - visible[i] + 499_999) // 500_000 for i in (0, 1))
        if rotation in (90, 270):
            width, height = height, width
        _require((number, media, crop, visible, rotation, width, height) == expected[:7])
        contents = self.read_contents(entries["/Contents"]) if "/Contents" in entries else ()
        _require(contents == expected.contents)
        fonts, images = effective.get("/Resources", ({}, {}))
        _require(len(fonts) == len(expected.fonts) and len(images) == len(expected.images))
        self.spend(len(fonts) + len(images))
        names = self.frame.names
        _require(fonts == {names[index]: (number, base) for index, number, base in expected.fonts})
        _require(images == {names[index]: number for index, number in expected.images})
        self.pages.append(number)

    def check_detached(self, value, depth=0):
        self.spend()
        _require(depth <= 32 and (not depth or value.objgen == (0, 0)))
        if isinstance(value, Array):
            for item in _array(value):
                self.check_detached(item, depth + 1)
        elif isinstance(value, Dictionary):
            _require(not _entries(value))
        else:
            _require(not isinstance(value, PdfStream))

    def check_structure(self, pdf):
        trailer = _entries(pdf.trailer, ("/Size", "/Root", "/Info", "/ID"))
        self.claim(trailer["/Size"], "integer", direct=True)
        _require(_integer(trailer["/Size"]) == len(self.objects) + 1)
        root = trailer["/Root"]
        _require(self.claim(root, "catalog", indirect=True) == self.frame.root)
        catalog = _entries(root, ("/Type", "/Pages"))
        self.claim(catalog["/Type"], "name", direct=True)
        _name(catalog["/Type"], "/Catalog")
        if "/ID" in trailer:
            self.claim(trailer["/ID"], "id", direct=True)
            identifiers = _array(trailer["/ID"], 2)
            _require(len(identifiers) == 2)
            for item in identifiers:
                self.claim(item, "string", direct=True)
                _require(isinstance(item, String))
        if "/Info" in trailer:
            info = trailer["/Info"]
            self.claim(info, "info", indirect=True)
            for key, item in _entries(info, (*_INFO, "/Trapped")).items():
                if key == "/Trapped":
                    self.claim(item, "trapped")
                    _name(item, "/True", "/False", "/Unknown")
                else:
                    self.claim(item, "string")
                    _require(isinstance(item, String))
        self.visit(catalog["/Pages"], None, {}, 1)
        _require(len(self.pages) == len(self.frame.pages))
        for number in self.frame.objects:
            value = pdf.get_object(number, 0)
            _require(value.objgen == (number, 0))
            if number not in self.roles:
                self.check_detached(value)
        _require(len(self.streams) == len(self.frame.streams))

    def check_streams(self, payloads):
        for expected in self.frame.streams:
            stream, image = self.streams[expected.object_number]
            _require(expected.role == int(image))
            keys = _STREAM_KEYS
            if image:
                keys += ("/Type", "/Subtype", "/ColorSpace", "/BitsPerComponent", "/Width", "/Height")
            entries = _entries(stream, keys, stream=True)
            for item in entries.values():
                self.claim(item, "stream_field", direct=True)
            if image:
                if "/Type" in entries:
                    _name(entries["/Type"], "/XObject")
                _name(entries["/Subtype"], "/Image")
                _name(entries["/ColorSpace"], "/DeviceRGB")
                _require(_integer(entries["/BitsPerComponent"]) == 8)
                _require((_integer(entries["/Width"]), _integer(entries["/Height"])) == (expected.width, expected.height))
            _require(_integer(entries["/Length"]) == expected.raw_length)
            filter_value = entries.get("/Filter")
            if isinstance(filter_value, Array):
                (filter_value,) = _array(filter_value, 1)
                self.claim(filter_value, "name", direct=True)
            raw = stream.read_raw_bytes()
            start = payloads[expected.object_number]
            _require(raw == memoryview(self.frame.source)[start:start + expected.raw_length])
            if filter_value is None:
                _require(len(raw) == expected.decoded_length)
            else:
                _name(filter_value, "/FlateDecode")
                _require(raw.startswith(b"\x78"))
                # Bound expansion before qpdf's eager decoding and syntax pass.
                bounded = decompressobj()
                sample = bounded.decompress(raw, expected.decoded_length + 1)
                _require(bounded.eof and not bounded.unused_data and len(sample) == expected.decoded_length)
                del sample
            decoded = stream.read_bytes()
            _require(len(decoded) == expected.decoded_length and sha256(decoded).digest() == expected.digest)


def inspect_frame(
    channel: BinaryIO, *, expected_ordinal: int, expected_document_count: int,
    remaining: FrameBudget,
) -> FrameBudget | str:
    """Check one admitted slot and expose only its remaining budget or a fixed failure."""
    try:
        frame = read_frame(
            channel, expected_ordinal=expected_ordinal,
            expected_document_count=expected_document_count, remaining=remaining,
        )
        _require(isinstance(frame, Frame))
        body, xref, footer = _source_layout(frame)
        with warnings.catch_warnings(), pikepdf.explicit_conversion():
            warnings.simplefilter("error")
            with pikepdf.open(
                BytesIO(frame.source), attempt_recovery=False, suppress_warnings=True,
                # Preserve the serialized page tree and shadowed declarations.
                inherit_page_attributes=False, conversion_mode="explicit",
            ) as pdf:
                _require(not pdf.is_encrypted and not pdf.is_linearized and not pdf.get_warnings())
                payloads = _check_xref(pdf, frame, body, xref, footer)
                reading = _Document(frame)
                reading.check_structure(pdf)
                reading.check_streams(payloads)
                _require(tuple(p.obj.objgen for p in pdf.pages) == tuple((p, 0) for p in reading.pages))
                _require(not pdf.get_warnings() and not pdf.check_pdf_syntax() and not pdf.get_warnings())
        return frame.remaining
    except Exception:
        # Parser exceptions and warnings can contain source text and identities.
        return _FAILURE
