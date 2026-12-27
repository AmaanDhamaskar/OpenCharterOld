# SPDX-License-Identifier: AGPL-3.0-or-later
"""Private one-page rasterization in the qualified offline T74 runtime."""

from contextlib import contextmanager
import math
import os
from pathlib import Path
from signal import SIGKILL
import subprocess
from tempfile import NamedTemporaryFile, TemporaryDirectory, TemporaryFile
from threading import Lock
from time import monotonic
from typing import BinaryIO, Callable, NamedTuple

from pdf_inspector_agreement import _read_checked_frame
from pdf_inspector_frame import Frame, FrameBudget, Page


_FAILURE = "pdf_standard_render_unavailable"
_POPPLER_ENV = {
    "PATH": "/usr/bin:/bin",
    "FONTCONFIG_FILE": "/opt/probe/pdf_renderer_fonts.conf",
    "FONTCONFIG_PATH": "/opt/probe",
    "HOME": "/nonexistent",
    "TMPDIR": "/tmp",
    "LC_ALL": "C",
    "MALLOC_ARENA_MAX": "2",
}
_WHITE = b"\xff\xff\xff"
_MAX_PAGE_SECONDS = 20


class RasterFailure(Exception):
    """Fixed failure from the private renderer boundary."""


class RasterPage(NamedTuple):
    width: int
    height: int
    rgb: bytes


def _require(condition):
    if not condition:
        raise RasterFailure(_FAILURE)


def _time_left(deadline, cancelled):
    _require(not cancelled())
    left = deadline - monotonic()
    _require(left > 0)
    return left


def _check_crop(page):
    for start in (0, 1):
        end = start + 2
        if page.crop[end] - page.crop[start] >= page.media[end] - page.media[start]:
            # Poppler can expand an oversized crop to the media extent before
            # clipping. When the extents tie, binary rounding can do the same.
            _require((page.visible[start], page.visible[end]) == (page.media[start], page.media[end]))


def _read_rgb(channel, header, size):
    _require(os.fstat(channel.fileno()).st_size == len(header) + size)
    channel.seek(0)
    _require(channel.read(len(header)) == header)
    pixels = channel.read(size)
    _require(len(pixels) == size and channel.read(1) == b"")
    return pixels


def _check_fractional_edges(page, pixels):
    left, bottom, right, top = page.visible
    extents = (right - left, top - bottom)
    if page.rotation in (90, 270):
        extents = extents[::-1]
    width, height = page.pixel_width, page.pixel_height
    row_bytes = width * 3
    # The integer Poppler slice can include the fractional padding. Require
    # white at a fractional edge instead of passing through unsupported marks.
    if extents[0] % 500_000:
        _require(all(pixels[end - 3:end] == _WHITE for end in range(row_bytes, len(pixels) + 1, row_bytes)))
    if extents[1] % 500_000:
        _require(pixels[-row_bytes:] == _WHITE * width)


def _render(source, index, page, size, deadline, cancelled):
    work = source.parent
    width, height = page.pixel_width, page.pixel_height
    header = f"P6\n{width} {height}\n255\n".encode("ascii")
    output_size = len(header) + size
    number = str(index + 1)
    command = [
        "/usr/bin/pdftoppm", "-f", number, "-l", number, "-singlefile",
        "-r", "144", "-cropbox", "-hide-annotations", "-aa", "no", "-aaVector", "no",
        str(source),
    ]

    with TemporaryFile(dir=work) as output, TemporaryFile(dir=work) as diagnostics:
        _time_left(deadline, cancelled)
        with subprocess.Popen(
            command, cwd=work, env=_POPPLER_ENV, stdin=subprocess.DEVNULL,
            stdout=output, stderr=diagnostics, shell=False, start_new_session=True,
        ) as child:
            try:
                while True:
                    left = _time_left(deadline, cancelled)
                    _require(os.fstat(output.fileno()).st_size <= output_size)
                    _require(os.fstat(diagnostics.fileno()).st_size == 0)
                    try:
                        status = child.wait(timeout=min(0.05, left))
                        break
                    except subprocess.TimeoutExpired:
                        continue
            finally:
                if child.poll() is None:
                    try:
                        os.killpg(child.pid, SIGKILL)
                    except ProcessLookupError:
                        pass
                    child.wait()
        _time_left(deadline, cancelled)
        _require(status == 0 and os.fstat(diagnostics.fileno()).st_size == 0)
        _require(all(path == source for path in work.iterdir()))
        pixels = _read_rgb(output, header, size)
        _check_fractional_edges(page, pixels)
        _time_left(deadline, cancelled)
        return RasterPage(width, height, pixels)


class _DocumentRenderer:
    def __init__(self, source, pages, remaining, deadline, cancelled):
        self.page_count = len(pages)
        self.remaining = remaining
        self._source = source
        self._pages = pages
        self._deadline = deadline
        self._cancelled = cancelled
        self._next_page = 0
        self._closed = False
        self._lock = Lock()

    def render_page(self, index: int, *, remaining_pixels: int, remaining_rgb_bytes: int) -> RasterPage:
        """Return one checked page under the caller's outstanding work budgets."""
        with self._lock:
            try:
                _require(not self._closed and type(index) is int and index == self._next_page < len(self._pages))
                _require(type(remaining_pixels) is int and type(remaining_rgb_bytes) is int)
                page = self._pages[index]
                pixels = page.pixel_width * page.pixel_height
                size = pixels * 3
                _require(pixels <= remaining_pixels and size <= remaining_rgb_bytes)
                _check_crop(page)
                deadline = min(self._deadline, monotonic() + _MAX_PAGE_SECONDS)
                rendered = _render(self._source, index, page, size, deadline, self._cancelled)
                self._next_page += 1
                return rendered
            except Exception:
                self._closed = True
                raise RasterFailure(_FAILURE) from None


@contextmanager
def open_standard_renderer(
    channel: BinaryIO, *, expected_ordinal: int, expected_document_count: int,
    remaining: FrameBudget, deadline: float, cancelled: Callable[[], bool],
):
    """Inspect and retain one admitted source for ordered rendering inside T74."""
    try:
        _require(type(deadline) in (int, float) and math.isfinite(deadline))
        _time_left(deadline, cancelled)
        frame = _read_checked_frame(
            channel, expected_ordinal=expected_ordinal, expected_document_count=expected_document_count,
            remaining=remaining,
        )
        _require(isinstance(frame, Frame))
        _time_left(deadline, cancelled)
        directory = TemporaryDirectory(prefix="signing-page-", dir="/tmp")
    except Exception:
        raise RasterFailure(_FAILURE) from None

    try:
        try:
            with NamedTemporaryFile(mode="wb", dir=directory.name, delete=False) as source:
                _require(source.write(frame.source) == len(frame.source))
                os.fchmod(source.fileno(), 0o400)
            renderer = _DocumentRenderer(Path(source.name), frame.pages, frame.remaining, deadline, cancelled)
            del frame
            _time_left(deadline, cancelled)
        except Exception:
            raise RasterFailure(_FAILURE) from None
        try:
            yield renderer
        finally:
            renderer._closed = True
    finally:
        try:
            directory.cleanup()
        except Exception:
            raise RasterFailure(_FAILURE) from None
