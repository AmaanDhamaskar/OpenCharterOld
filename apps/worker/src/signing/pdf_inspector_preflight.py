# SPDX-License-Identifier: AGPL-3.0-or-later
"""Private serialized layout checks for the exact admitted PDF frame."""

from binascii import unhexlify
from dataclasses import dataclass
import re
from typing import BinaryIO

from pdf_inspector_frame import Frame, FrameBudget, read_frame


_FAILURE = "pdf_inspector_unavailable"
_SPACE = b" \t\r\n"
_EOL = rb"(?:\r\n|\n|\r)"
_HEADER = re.compile(rb"%PDF-1\.[4-7]" + _EOL + rb"(?:%[\x80-\xff]{4,31}" + _EOL + rb")?")
_FOOTER = re.compile(rb"[\r\n]startxref" + _EOL + rb"(0|[1-9][0-9]{0,15})" + _EOL + rb"%%EOF(?:" + _EOL + rb")?\Z")


class _Disagreement(Exception):
    pass


def _require(condition):
    if not condition:
        raise _Disagreement


@dataclass(frozen=True)
class _Preflight:
    frame: Frame
    body_offset: int
    xref_offset: int
    footer_offset: int
    offsets: tuple[int, ...]
    fields: dict[bytes, object]
    values: dict[int, object]
    payloads: dict[int, int]


def _source_layout(frame):
    source = frame.source
    header = _HEADER.match(source)
    footer = _FOOTER.search(source, max(0, len(source) - 45))
    _require(header is not None and footer is not None)
    xref = int(footer[1])
    _require(header.end() < xref < footer.start() and source[xref - 1] in b"\r\n")
    _require(source[xref:xref + 5] in (b"xref\n", b"xref\r"))
    return header.end(), xref, footer.start()


# Native inspection separately interprets page and stream facts.
_SEPARATORS = re.compile(rb"(?:[\x00\t\n\f\r ]++|%[^\r\n]*+)*+")
_TOKEN = re.compile(
    rb"/[^\x00\t\n\f\r ()<>\[\]/%]*|<<|>>|<[0-9a-fA-F\x00\t\n\f\r ]*>"
    rb"|[\[\](]|[^\x00\t\n\f\r ()<>\[\]/%]+"
)
_STRING_TOKEN = re.compile(rb"\\[nrtbf()\\\r\n0-7]|[\\()]")
_OCTAL_TAIL = re.compile(rb"[0-7]{0,2}")
_LITERAL_ESCAPES = dict(zip(b"nrtbf()\\", b"\n\r\t\b\f()\\", strict=True))
_PDF_SPACE = b"\x00\t\n\f\r "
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
_MAX_DEPTH = 32
_MAX_ENTRIES = 4096
_VALUE_WORK = 100_000


def _decoded_name(token):
    _require(1 < len(token) <= 1025 and all(0x21 <= byte <= 0x7e and byte not in b"{}" for byte in token))

    def escape(match):
        _require(match[1] is not None and match[1] != b"00")
        return bytes([int(match[1], 16)])

    return _NAME_ESCAPE.sub(escape, token)


@dataclass(frozen=True)
class _Reference:
    number: int


@dataclass(frozen=True)
class _PdfString:
    is_hex: bool
    data: bytes


class _SerializedValues:
    def __init__(self, source, object_count):
        self.source = source
        self.object_count = object_count
        self.remaining = _VALUE_WORK

    def spend(self):
        self.remaining -= 1
        _require(self.remaining >= 0)

    def literal(self, start):
        limit = min(self.end, start + _STRING_LENGTH)
        data = bytearray()
        depth = 1
        while depth:
            delimiter = _STRING_TOKEN.search(self.source, self.position, limit)
            _require(delimiter is not None and delimiter[0] != b"\\")
            raw = self.source[self.position:delimiter.start()]
            data.extend(raw.replace(b"\r\n", b"\n").replace(b"\r", b"\n"))
            self.position = delimiter.end()
            token = delimiter[0]
            if token == b"(":
                depth += 1
                _require(depth <= _MAX_DEPTH)
            elif token == b")":
                depth -= 1
                if depth == 0:
                    break

            if len(token) == 1:
                data.extend(token)
                continue
            escaped = token[1]
            if escaped in _LITERAL_ESCAPES:
                data.append(_LITERAL_ESCAPES[escaped])
            elif escaped in b"01234567":
                first_digit = self.position - 1
                self.position = _OCTAL_TAIL.match(self.source, self.position, limit).end()
                data.append(int(self.source[first_digit:self.position], 8) & 0xff)
            elif escaped == 13 and self.source.startswith(b"\n", self.position, limit):
                self.position += 1
            # Escaped line endings contribute no bytes.
        return _PdfString(False, bytes(data))

    def token(self):
        start = _SEPARATORS.match(self.source, self.position, self.end).end()
        if start == self.end:
            return None
        match = _TOKEN.match(self.source, start, self.end)
        _require(match is not None)
        self.position = match.end()
        first = self.source[start:start + 1]
        if first == b"(":
            return self.literal(start)
        if first == b"<" and self.source[start + 1:start + 2] != b"<":
            _require(self.position - start <= _STRING_LENGTH)
            digits = self.source[start + 1:self.position - 1].translate(None, _PDF_SPACE)
            return _PdfString(True, unhexlify(digits + b"0" * (len(digits) % 2)))
        _require(self.position - start <= (1025 if first == b"/" else 64))
        return match[0]

    def value(self, token, depth=0):
        self.spend()
        _require(token is not None)
        if isinstance(token, _PdfString):
            return token
        if token == b"[":
            _require(depth < _MAX_DEPTH)
            items = []
            while (item := self.token()) != b"]":
                _require(len(items) < _MAX_ENTRIES)
                items.append(self.value(item, depth + 1))
            return items
        if token == b"<<":
            _require(depth < _MAX_DEPTH)
            entries = {}
            while (key := self.token()) != b">>":
                _require(isinstance(key, bytes) and key.startswith(b"/") and len(entries) < _MAX_ENTRIES)
                self.spend()
                key = _decoded_name(key)
                _require(key not in entries)
                entries[key] = self.value(self.token(), depth + 1)
            return entries
        if token.startswith(b"/"):
            return _decoded_name(token)
        if token in (b"true", b"false", b"null"):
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
        _require(isinstance(ids, list) and len(ids) == 2 and all(isinstance(item, _PdfString) for item in ids))

    physical_order = sorted(zip(offsets, frame.objects, strict=True))
    _require(not source[body:physical_order[0][0]].strip(_SPACE))
    lengths = {stream.object_number: stream.raw_length for stream in frame.streams}
    values, payloads = {}, {}
    for (start, number), (end, _) in zip(physical_order, physical_order[1:] + [(xref, 0)]):
        values[number], payload = _check_object(reader, start, end, number, lengths.get(number))
        if payload is not None:
            payloads[number] = payload
    return _Preflight(frame, body, xref, footer, tuple(offsets), fields, values, payloads)


def _read_preflight(
    channel: BinaryIO, *, expected_ordinal: int, expected_document_count: int,
    remaining: FrameBudget,
) -> _Preflight | str:
    """Keep bounded layout evidence with its source for the native inspection."""
    try:
        frame = read_frame(
            channel, expected_ordinal=expected_ordinal,
            expected_document_count=expected_document_count, remaining=remaining,
        )
        _require(isinstance(frame, Frame))
        return _read_classic_layout(frame, *_source_layout(frame))
    except Exception:
        # Neither frame nor layout failures expose private parser diagnostics.
        return _FAILURE
