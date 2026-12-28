# SPDX-License-Identifier: AGPL-3.0-or-later
"""Private T149 layout and value evidence. The source stays in its T99 frame."""

from struct import Struct

from pdf_inspector_preflight import (
    _FAILURE, _MAX_DEPTH, _MAX_ENTRIES, _NUMBER, _STRING_LENGTH, _VALUE_WORK,
    _PdfString, _Preflight, _Reference, _require,
)


_HEADER = Struct(">8sHHIHHI32sBIIIH")
_OBJECT = Struct(">IIB")
_SPAN = Struct(">II")
_TAG = Struct(">B")
_TAGGED_U32 = Struct(">BI")
_U32 = Struct(">I")
_SCALARS = {b"null": 0, b"false": 1, b"true": 2}
_INTEGER, _REAL, _NAME, _LITERAL, _HEX, _REFERENCE, _ARRAY, _DICTIONARY = range(3, 11)

# Decoded octets occupy at most the source size. Each value or key adds
# at most five bytes, each object nine, and each stream span eight.
_MAX_PROJECTION_BYTES = 9 * 1024 * 1024


class _Writer:
    def __init__(self, output=None):
        self.output = output
        self.position = 0
        self.remaining = _VALUE_WORK

    def spend(self):
        self.remaining -= 1
        _require(self.remaining >= 0)

    def reserve(self, size):
        start = self.position
        self.position += size
        limit = _MAX_PROJECTION_BYTES if self.output is None else len(self.output)
        _require(self.position <= limit)
        return start

    def record(self, layout, *items):
        start = self.reserve(layout.size)
        if self.output is not None:
            layout.pack_into(self.output, start, *items)

    def binary(self, octets, *, skip=0):
        start = self.reserve(len(octets) - skip)
        if self.output is not None:
            self.output[start:self.position] = memoryview(octets)[skip:]

    def name(self, name, *, key=False):
        _require(1 < len(name) <= 1025 and name.startswith(b"/"))
        length = len(name) - 1
        if key:
            self.record(_U32, length)
        else:
            self.record(_TAGGED_U32, _NAME, length)
        self.binary(name, skip=1)

    def value(self, value, depth=0):
        self.spend()
        if isinstance(value, _PdfString):
            _require(len(value.data) <= _STRING_LENGTH - 2)
            self.record(_TAGGED_U32, _HEX if value.is_hex else _LITERAL, len(value.data))
            self.binary(value.data)
        elif isinstance(value, _Reference):
            self.record(_TAGGED_U32, _REFERENCE, value.number << 16)
        elif isinstance(value, list):
            _require(depth < _MAX_DEPTH and len(value) <= _MAX_ENTRIES)
            self.record(_TAGGED_U32, _ARRAY, len(value))
            for item in value:
                self.value(item, depth + 1)
        elif isinstance(value, dict):
            _require(depth < _MAX_DEPTH and len(value) <= _MAX_ENTRIES)
            self.record(_TAGGED_U32, _DICTIONARY, len(value))
            for key, item in value.items():
                self.spend()
                self.name(key, key=True)
                self.value(item, depth + 1)
        elif value in _SCALARS:
            self.record(_TAG, _SCALARS[value])
        elif value.startswith(b"/"):
            self.name(value)
        else:
            _require(len(value) <= 64 and _NUMBER.fullmatch(value) is not None)
            self.record(_TAGGED_U32, _REAL if b"." in value else _INTEGER, len(value))
            self.binary(value)


def _write_projection(writer, preflight, total):
    frame = preflight.frame
    writer.record(
        _HEADER, b"OCPDFPV\0", 1, 0, total, frame.ordinal, frame.document_count,
        len(frame.source), frame.source_digest, frame.source[7], preflight.body_offset,
        preflight.xref_offset, preflight.footer_offset, len(frame.objects),
    )
    writer.value(preflight.fields)
    streams = iter(frame.streams)
    stream = next(streams, None)
    for number, offset in zip(frame.objects, preflight.offsets, strict=True):
        payload = preflight.payloads.get(number)
        writer.record(_OBJECT, number << 16, offset, int(payload is not None))
        if payload is not None:
            _require(stream is not None and stream.object_number == number)
            writer.record(_SPAN, payload, stream.raw_length)
            stream = next(streams, None)
        writer.value(preflight.values[number])
    _require(stream is None)


def _project_preflight(preflight: _Preflight | str) -> bytes | str:
    """Project one validated slot in memory, or return its fixed failure."""
    try:
        _require(isinstance(preflight, _Preflight))
        measure = _Writer()
        _write_projection(measure, preflight, 0)
        output = bytearray(measure.position)
        writer = _Writer(output)
        _write_projection(writer, preflight, measure.position)
        _require(writer.position == measure.position)
        return bytes(output)
    except Exception:
        return _FAILURE
