# SPDX-License-Identifier: AGPL-3.0-or-later
"""Private agreement gate for the qualified offline pikepdf runtime."""

from dataclasses import dataclass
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


# This reader checks the serialized envelopes. Qpdf interprets page and stream facts.
_SEPARATORS = re.compile(rb"(?:[\x00\t\n\f\r ]++|%[^\r\n]*+)*+")
_TOKEN = re.compile(
    rb"/[^\x00\t\n\f\r ()<>\[\]/%]*|<<|>>|<[0-9a-fA-F\x00\t\n\f\r ]*>"
    rb"|[\[\](]|[^\x00\t\n\f\r ()<>\[\]/%]+"
)
_STRING_TOKEN = re.compile(rb"\\[nrtbf()\\\r\n0-7]|[\\()]")
_NAME_ESCAPE = re.compile(rb"#([0-9a-fA-F]{2})?")
_NUMBER = re.compile(rb"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)")
_OBJECT_NUMBER = re.compile(rb"[1-9][0-9]{0,4}")
_STREAM_START = re.compile(rb"[ \t\r\n]+stream\r?\n")
_STREAM_EOL = re.compile(rb"\r?\n")
_OBJECT_END = re.compile(rb"[ \t\r\n]+endobj[ \t\r\n]+")
_XREF = re.compile(rb"xref" + _EOL)
_XREF_SECTION = re.compile(rb"(0|[1-9][0-9]{0,4}) ([1-9][0-9]{0,4})" + _EOL)
_XREF_ROW = re.compile(rb"([0-9]{10}) ([0-9]{5}) ([fn]) ?" + _EOL)
_XREF_GAP = re.compile(rb"(?:[ \t]*" + _EOL + rb")+")
_TRAILER = re.compile(rb"trailer" + _EOL)
_TRAILER_KEYS = {b"/Size", b"/Root", b"/Info", b"/ID"}
_STRING_LENGTH = 65_538


def _decoded_name(token):
    _require(1 < len(token) <= 1025 and all(0x21 <= byte <= 0x7e and byte not in b"{}" for byte in token))

    def escape(match):
        _require(match[1] is not None and match[1] != b"00")
        return bytes([int(match[1], 16)])

    return _NAME_ESCAPE.sub(escape, token)


@dataclass(frozen=True)
class _Reference:
    number: int


class _SerializedValues:
    def __init__(self, source, object_count):
        self.source = source
        self.object_count = object_count
        self.remaining = 100_000

    def spend(self):
        self.remaining -= 1
        _require(self.remaining >= 0)

    def token(self):
        start = _SEPARATORS.match(self.source, self.position, self.end).end()
        if start == self.end:
            return None
        match = _TOKEN.match(self.source, start, self.end)
        _require(match is not None)
        self.position = match.end()
        first = self.source[start:start + 1]
        if first == b"(":
            depth = 1
            while depth:
                closing = _STRING_TOKEN.search(self.source, self.position, min(self.end, start + _STRING_LENGTH))
                _require(closing is not None and closing[0] != b"\\")
                self.position = closing.end()
                depth += (closing[0] == b"(") - (closing[0] == b")")
                _require(depth <= 32)
            return b"("
        if first == b"<" and self.source[start + 1:start + 2] != b"<":
            _require(self.position - start <= _STRING_LENGTH)
            return b"<"
        _require(self.position - start <= (1025 if first == b"/" else 64))
        return match[0]

    def value(self, token, depth=0):
        self.spend()
        _require(token is not None)
        if token == b"[":
            _require(depth < 32)
            items = []
            while (item := self.token()) != b"]":
                _require(len(items) < 4096)
                items.append(self.value(item, depth + 1))
            return items
        if token == b"<<":
            _require(depth < 32)
            entries = {}
            while (key := self.token()) != b">>":
                _require(key is not None and key.startswith(b"/") and len(entries) < 4096)
                self.spend()
                key = _decoded_name(key)
                _require(key not in entries)
                entries[key] = self.value(self.token(), depth + 1)
            return entries
        if token.startswith(b"/"):
            return _decoded_name(token)
        if token in (b"(", b"<", b"true", b"false", b"null"):
            return token
        _require(_NUMBER.fullmatch(token) is not None)
        if _OBJECT_NUMBER.fullmatch(token):
            after_number = self.position
            if self.token() == b"0" and self.token() == b"R":
                number = int(token)
                _require(number <= self.object_count)
                return _Reference(number)
            self.position = after_number
        return token

    def read(self, start, end):
        self.position, self.end = start, end
        return self.value(self.token())


def _check_object(reader, start, end, number, raw_length):
    source = reader.source
    marker = f"{number} 0 obj".encode("ascii")
    _require(start < end and source[start - 1] in b"\r\n")
    value_start = start + len(marker)
    _require(value_start < end and source.startswith(marker, start, end) and source[value_start] in b"\r\n")
    value = reader.read(value_start, end)
    position = reader.position
    payload = None
    if isinstance(value, dict):
        kind = value.get(b"/Type")
        _require(b"/Linearized" not in value)
        if kind is not None:
            _require(isinstance(kind, bytes) and kind.startswith(b"/") and kind not in (b"/XRef", b"/ObjStm"))
    if raw_length is not None:
        _require(isinstance(value, dict) and value.get(b"/Length") == str(raw_length).encode("ascii"))
        line = _STREAM_START.match(source, position, end)
        _require(line is not None)
        payload = line.end()
        line = _STREAM_EOL.match(source, payload + raw_length, end)
        _require(line is not None and source.startswith(b"endstream", line.end(), end))
        position = line.end() + len(b"endstream")
    _require(_OBJECT_END.fullmatch(source, position, end) is not None)
    return value, payload


def _read_classic_layout(frame, body, xref, footer):
    source = frame.source
    cursor = _XREF.match(source, xref).end()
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
                _require((row[2], row[3]) == (b"00000", b"n") and body <= offset < xref)
                offsets.append(offset)
            index += 1
            cursor = row.end()
    _require(index == len(frame.objects) + 1)

    reader = _SerializedValues(source, len(offsets))
    start = trailer.end()
    while start < footer and source[start] in _SPACE:
        start += 1
    _require(source.startswith(b"<<", start, footer))
    fields = reader.read(start, footer)
    _require(isinstance(fields, dict) and fields.keys() <= _TRAILER_KEYS)
    _require(not source[reader.position:footer].strip(_SPACE))
    _require(fields.get(b"/Size") == str(index).encode("ascii"))
    _require(fields.get(b"/Root") == _Reference(frame.root))
    if b"/Info" in fields:
        _require(isinstance(fields[b"/Info"], _Reference))
    if b"/ID" in fields:
        ids = fields[b"/ID"]
        _require(isinstance(ids, list) and len(ids) == 2 and all(item in (b"(", b"<") for item in ids))

    physical_order = sorted(zip(offsets, frame.objects, strict=True))
    _require(not source[body:physical_order[0][0]].strip(_SPACE))
    lengths = {stream.object_number: stream.raw_length for stream in frame.streams}
    values, payloads = {}, {}
    for (start, number), (end, _) in zip(physical_order, physical_order[1:] + [(xref, 0)]):
        values[number], payload = _check_object(reader, start, end, number, lengths.get(number))
        if payload is not None:
            payloads[number] = payload
    return offsets, fields, values, payloads


def _check_native_xref(pdf, frame, offsets):
    native = {
        identity: entry
        for identity, entry in pdf.get_xref_table().items()
        if (*identity, entry.type) != (0, 65535, 0)
    }
    _require(native.keys() == {(number, 0) for number in frame.objects})
    for number, offset in zip(frame.objects, offsets, strict=True):
        entry = native[number, 0]
        _require((entry.type, entry.offset) == (1, offset))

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

    def check_detached(self, value, serialized, identity):
        self.spend()
        if serialized == b"null":
            # Pikepdf represents both direct and indirect nulls as None.
            _require(value is None)
            return
        _require(value is not None and value.objgen == identity and not isinstance(serialized, _Reference))
        if isinstance(serialized, list):
            items = _array(value)
            _require(len(items) == len(serialized))
            for item, token in zip(items, serialized, strict=True):
                self.check_detached(item, token, (0, 0))
        elif isinstance(serialized, dict):
            _require(not serialized and not _entries(value))
        else:
            _require(not isinstance(value, (Array, Dictionary, PdfStream)))

    def check_structure(self, pdf, fields, values):
        trailer = _entries(pdf.trailer, ("/Size", "/Root", "/Info", "/ID"))
        _require(trailer.keys() == {key.decode("ascii") for key in fields})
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
            _require(self.claim(info, "info", indirect=True) == fields[b"/Info"].number)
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
            if number in self.roles:
                _require(value is not None and value.objgen == (number, 0))
            else:
                self.check_detached(value, values[number], (number, 0))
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


def _read_checked_frame(
    channel: BinaryIO, *, expected_ordinal: int, expected_document_count: int,
    remaining: FrameBudget,
) -> Frame | str:
    """Return the exact immutable frame only after independent agreement."""
    try:
        frame = read_frame(
            channel, expected_ordinal=expected_ordinal,
            expected_document_count=expected_document_count, remaining=remaining,
        )
        _require(isinstance(frame, Frame))
        offsets, fields, values, payloads = _read_classic_layout(frame, *_source_layout(frame))
        with warnings.catch_warnings(), pikepdf.explicit_conversion():
            warnings.simplefilter("error")
            with pikepdf.open(
                BytesIO(frame.source), attempt_recovery=False, ignore_xref_streams=True,
                suppress_warnings=True,
                # Preserve the serialized page tree and shadowed declarations.
                inherit_page_attributes=False, conversion_mode="explicit",
            ) as pdf:
                _require(not pdf.is_encrypted and not pdf.is_linearized and not pdf.get_warnings())
                _check_native_xref(pdf, frame, offsets)
                reading = _Document(frame)
                reading.check_structure(pdf, fields, values)
                reading.check_streams(payloads)
                _require(tuple(p.obj.objgen for p in pdf.pages) == tuple((p, 0) for p in reading.pages))
                _require(not pdf.get_warnings() and not pdf.check_pdf_syntax() and not pdf.get_warnings())
        return frame
    except Exception:
        # Parser exceptions and warnings can contain source text and identities.
        return _FAILURE


def inspect_frame(
    channel: BinaryIO, *, expected_ordinal: int, expected_document_count: int,
    remaining: FrameBudget,
) -> FrameBudget | str:
    """Check one admitted slot and expose only its remaining budget or a fixed failure."""
    frame = _read_checked_frame(
        channel, expected_ordinal=expected_ordinal, expected_document_count=expected_document_count,
        remaining=remaining,
    )
    return frame.remaining if isinstance(frame, Frame) else frame
