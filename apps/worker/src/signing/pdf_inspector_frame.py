# SPDX-License-Identifier: AGPL-3.0-or-later
"""Read the private T94 wire format without interpreting the PDF."""

from hashlib import sha256
from struct import Struct
from typing import BinaryIO, NamedTuple


_MIB = 1024 * 1024
_HEADER = Struct(">8sHHII")
_PREFIX = Struct(">HH32sIHHHH")
_STREAM = Struct(">IBIIHH32s")
_PAGE = Struct(">I12q6H")
_ID = Struct(">I")
_NAME_LENGTH = Struct(">H")
_FONT = Struct(">HIB")
_IMAGE = Struct(">HI")
_MAX_FACTS_OVERHEAD = 507_948
_MAX_OBJECTS = 16_383
_MAX_NAME = 1024
_MAX_DOCUMENTS = 8
_MAX_COORDINATE = 32_768_000_000
_MAX_SIDE = 4096
_MAX_PIXELS = 16_000_000
_CONTENT, _RGB = 0, 1
_INVALID = "invalid_pdf_inspector_frame"


class FrameBudget(NamedTuple):
    """Trusted remaining set budget for work measurable from the wire."""

    source_bytes: int = 32 * _MIB
    pages: int = 200
    pixels: int = 256_000_000
    streams: int = 4096
    raw_bytes: int = 16 * _MIB
    decoded_bytes: int = 64 * _MIB
    image_pixels: int = 32_000_000
    mapped_pixels: int = 64_000_000
    content_occurrences: int = 16_384
    content_bytes: int = 64 * _MIB
    resource_bindings: int = 65_536


_DOCUMENT_LIMITS = FrameBudget(
    source_bytes=8 * _MIB, pages=128, pixels=128_000_000, streams=2048,
    raw_bytes=8 * _MIB, decoded_bytes=32 * _MIB, image_pixels=16_000_000,
    mapped_pixels=32_000_000, content_occurrences=8192, content_bytes=32 * _MIB,
    resource_bindings=32_768,
)


class Stream(NamedTuple):
    object_number: int
    role: int
    raw_length: int
    decoded_length: int
    width: int
    height: int
    digest: bytes


_Box = tuple[int, int, int, int]


class Page(NamedTuple):
    object_number: int
    media: _Box
    crop: _Box
    visible: _Box
    rotation: int
    pixel_width: int
    pixel_height: int
    contents: tuple[int, ...]
    fonts: tuple[tuple[int, int, int], ...]  # name index, object number, base font
    images: tuple[tuple[int, int], ...]     # name index, object number


class Frame(NamedTuple):
    ordinal: int
    document_count: int
    source_digest: bytes
    root: int
    objects: tuple[int, ...]
    names: tuple[bytes, ...]
    streams: tuple[Stream, ...]
    pages: tuple[Page, ...]
    source: bytes
    remaining: FrameBudget


class _InvalidFrame(Exception):
    pass


def _require(condition):
    if not condition:
        raise _InvalidFrame


def _read_exact(channel, size):
    data = bytearray(size)
    with memoryview(data) as view:
        offset = 0
        while offset < size:
            count = channel.readinto(view[offset:])
            _require(type(count) is int and 0 < count <= size - offset)
            offset += count
    return bytes(data)


class _Facts:
    def __init__(self, channel, length):
        self.channel = channel
        self.left = length

    def require_bytes(self, length):
        _require(0 <= length <= self.left)

    def read(self, length):
        self.require_bytes(length)
        self.left -= length
        return _read_exact(self.channel, length)

    def unpack(self, record):
        return record.unpack(self.read(record.size))


def _object(identity, maximum, *, allow_inline=False):
    number, generation = divmod(identity, 1 << 16)
    _require(generation == 0 and int(not allow_inline) <= number <= maximum)
    return number


def _read_names(facts, count, source_length):
    names = []
    remaining = source_length
    previous = b""
    for _ in range(count):
        (length,) = facts.unpack(_NAME_LENGTH)
        _require(0 < length <= min(_MAX_NAME, remaining))
        name = facts.read(length)
        _require(previous < name and b"\0" not in name)
        names.append(name)
        previous = name
        remaining -= length
    return tuple(names)


def _read_streams(facts, count, object_count, root, source_length, limits):
    streams = {}
    raw_total = decoded_total = image_pixels = previous = 0
    for _ in range(count):
        identity, role, raw, decoded, width, height, digest = facts.unpack(_STREAM)
        number = _object(identity, object_count)
        _require(previous < number and number != root)
        _require(raw <= source_length and decoded <= 16 * _MIB and (raw or not decoded))
        raw_total += raw
        decoded_total += decoded
        _require(raw_total <= min(source_length, limits.raw_bytes) and decoded_total <= limits.decoded_bytes)
        if role == _CONTENT:
            _require(width == height == 0)
        else:
            _require(role == _RGB and 0 < width <= _MAX_SIDE and 0 < height <= _MAX_SIDE)
            _require(decoded == 3 * width * height)
            image_pixels += width * height
            _require(image_pixels <= limits.image_pixels)
        streams[number] = Stream(number, role, raw, decoded, width, height, digest)
        previous = number
    return streams, raw_total, decoded_total, image_pixels


def _geometry(media, crop, visible, rotation, width, height):
    for left, bottom, right, top in (media, crop, visible):
        _require(-_MAX_COORDINATE <= left < right <= _MAX_COORDINATE)
        _require(-_MAX_COORDINATE <= bottom < top <= _MAX_COORDINATE)
    _require(visible == (
        max(media[0], crop[0]), max(media[1], crop[1]),
        min(media[2], crop[2]), min(media[3], crop[3]),
    ))
    _require(rotation in (0, 90, 180, 270))
    horizontal = (visible[2] - visible[0] + 499_999) // 500_000
    vertical = (visible[3] - visible[1] + 499_999) // 500_000
    upright = (vertical, horizontal) if rotation in (90, 270) else (horizontal, vertical)
    _require((width, height) == upright and max(upright) <= _MAX_SIDE)
    _require(width * height <= _MAX_PIXELS)
    return width * height


def _read_bindings(facts, count, record, name_count, used_names):
    previous = -1
    for _ in range(count):
        index, *binding = facts.unpack(record)
        _require(previous < index < name_count)
        previous = index
        used_names.add(index)
        yield index, binding


def _read_pages(facts, count, object_count, name_count, root, streams, limits):
    pages, used_names, used_contents = [], set(), set()
    page_ids = {root}
    indirect_fonts = {}
    pixels = occurrences = bindings = content_bytes = mapped_pixels = 0
    for _ in range(count):
        identity, *fields = facts.unpack(_PAGE)
        number = _object(identity, object_count)
        _require(number not in page_ids and number not in streams and number not in indirect_fonts)
        page_ids.add(number)
        media, crop, visible = tuple(fields[:4]), tuple(fields[4:8]), tuple(fields[8:12])
        rotation, width, height, content_count, font_count, image_count = fields[12:]
        pixels += _geometry(media, crop, visible, rotation, width, height)
        occurrences += content_count
        bindings += font_count + image_count
        _require(pixels <= limits.pixels and occurrences <= limits.content_occurrences)
        _require(bindings <= limits.resource_bindings and max(font_count, image_count) <= name_count)
        facts.require_bytes(content_count * _ID.size + font_count * _FONT.size + image_count * _IMAGE.size)

        contents = []
        for _ in range(content_count):
            stream = streams.get(_object(facts.unpack(_ID)[0], object_count))
            _require(stream is not None and stream.role == _CONTENT)
            content_bytes += stream.decoded_length
            _require(content_bytes <= limits.content_bytes)
            contents.append(stream.object_number)
            used_contents.add(stream.object_number)

        fonts = []
        for index, (identity, base) in _read_bindings(facts, font_count, _FONT, name_count, used_names):
            font = _object(identity, object_count, allow_inline=True)
            _require(base in (1, 2, 3) and font not in page_ids and font not in streams)
            if font:
                _require(indirect_fonts.setdefault(font, base) == base)
            fonts.append((index, font, base))

        images = []
        for index, (identity,) in _read_bindings(facts, image_count, _IMAGE, name_count, used_names):
            stream = streams.get(_object(identity, object_count))
            _require(stream is not None and stream.role == _RGB)
            mapped_pixels += stream.width * stream.height
            _require(mapped_pixels <= limits.mapped_pixels)
            images.append((index, stream.object_number))
        pages.append(Page(
            number, media, crop, visible, rotation, width, height,
            tuple(contents), tuple(fonts), tuple(images),
        ))

    _require(len(used_names) == name_count)
    _require(all(s.role != _CONTENT or s.object_number in used_contents for s in streams.values()))
    return tuple(pages), pixels, mapped_pixels, occurrences, content_bytes, bindings


def read_frame(
    channel: BinaryIO, *, expected_ordinal: int, expected_document_count: int,
    remaining: FrameBudget,
) -> Frame | str:
    """Consume one blocking private channel through EOF, or return a fixed failure."""
    try:
        _require(type(expected_ordinal) is int and type(expected_document_count) is int)
        _require(0 <= expected_ordinal < expected_document_count <= _MAX_DOCUMENTS)
        _require(type(remaining) is FrameBudget and all(type(n) is int and n >= 0 for n in remaining))
        limits = FrameBudget(*(min(a, b) for a, b in zip(_DOCUMENT_LIMITS, remaining, strict=True)))
        magic, version, reserved, facts_length, source_length = _HEADER.unpack(_read_exact(channel, _HEADER.size))
        _require((magic, version, reserved) == (b"OCPDFIN\0", 1, 0))
        _require(0 < source_length <= limits.source_bytes)
        _require(_PREFIX.size <= facts_length <= source_length + _MAX_FACTS_OVERHEAD)

        facts = _Facts(channel, facts_length)
        ordinal, document_count, source_digest, root_id, objects, names, streams, pages = facts.unpack(_PREFIX)
        _require((ordinal, document_count) == (expected_ordinal, expected_document_count))
        _require(0 < objects <= _MAX_OBJECTS and 0 < pages <= limits.pages)
        _require(streams <= limits.streams and 1 + streams + pages <= objects)
        _require(names <= limits.resource_bindings and names <= source_length)
        facts.require_bytes(objects * _ID.size + names * 3 + streams * _STREAM.size + pages * _PAGE.size)
        root = _object(root_id, objects)
        object_numbers = tuple(range(1, objects + 1))
        for number in object_numbers:
            _require(facts.unpack(_ID)[0] == number << 16)

        raw_names = _read_names(facts, names, source_length)
        by_number, raw, decoded, images = _read_streams(facts, streams, objects, root, source_length, limits)
        page_records, pixels, mapped, occurrences, content, bindings = _read_pages(
            facts, pages, objects, names, root, by_number, limits,
        )
        _require(facts.left == 0)
        source = _read_exact(channel, source_length)
        _require(channel.read(1) == b"" and sha256(source).digest() == source_digest)
        usage = (source_length, pages, pixels, streams, raw, decoded, images, mapped, occurrences, content, bindings)
        available = FrameBudget(*(a - b for a, b in zip(remaining, usage, strict=True)))
        return Frame(ordinal, document_count, source_digest, root, object_numbers, raw_names,
                     tuple(by_number.values()), page_records, source, available)
    except (_InvalidFrame, OSError, ValueError, MemoryError):
        return _INVALID
