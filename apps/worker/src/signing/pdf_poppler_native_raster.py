# SPDX-License-Identifier: AGPL-3.0-or-later
"""Private dependency-free T76 P6 and fractional edge checks."""

import os


_WHITE = b"\xff\xff\xff"


def read_rgb(channel, header, size, require):
    require(os.fstat(channel.fileno()).st_size == len(header) + size)
    channel.seek(0)
    require(channel.read(len(header)) == header)
    pixels = channel.read(size)
    require(len(pixels) == size and channel.read(1) == b"")
    return pixels


def check_fractional_edges(page, pixels, require):
    left, bottom, right, top = page.visible
    extents = (right - left, top - bottom)
    if page.rotation in (90, 270):
        extents = extents[::-1]
    width, height = page.pixel_width, page.pixel_height
    row_bytes = width * 3
    # The integer Poppler slice can include the fractional padding. Require
    # white at a fractional edge instead of passing through unsupported marks.
    if extents[0] % 500_000:
        require(all(pixels[end - 3:end] == _WHITE for end in range(row_bytes, len(pixels) + 1, row_bytes)))
    if extents[1] % 500_000:
        require(pixels[-row_bytes:] == _WHITE * width)
