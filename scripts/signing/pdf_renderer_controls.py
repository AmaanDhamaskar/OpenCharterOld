# SPDX-License-Identifier: AGPL-3.0-or-later
"""Exercise T61/T75-bound synthetic pages in the pinned native renderer."""

from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import BytesIO, StringIO
from pathlib import Path
from signal import SIGKILL
import sys
from threading import Event
from time import monotonic
from unittest.mock import MagicMock, patch

from pdf_inspector_agreement import inspect_frame
from pdf_inspector_frame import Frame, FrameBudget, read_frame
import pdf_standard_renderer as renderer


_WHITE, _BLACK = b"\xff\xff\xff", b"\x00\x00\x00"
_RED, _GREEN, _BLUE = b"\xff\x00\x00", b"\x00\xff\x00", b"\x00\x00\xff"
_MARK = b"\xff\x00\x80"
_HEADER = b"P6\n56 288\n255\n"
_SIZE = 56 * 288
_PPM = _HEADER + _WHITE * _SIZE
_FAILURE = "pdf_standard_render_unavailable"


def _open(frame, *, cancelled=lambda: False, deadline=None):
    return renderer.open_standard_renderer(
        BytesIO(frame), expected_ordinal=0, expected_document_count=1,
        remaining=FrameBudget(), deadline=monotonic() + 20 if deadline is None else deadline,
        cancelled=cancelled,
    )


def _render(document, index, *, pixels=16_000_000, rgb_bytes=48_000_000):
    return document.render_page(index, remaining_pixels=pixels, remaining_rgb_bytes=rgb_bytes)


def _reject(require, reason, operation, *args, **options):
    try:
        operation(*args, **options)
    except renderer.RasterFailure as error:
        require(str(error) == _FAILURE and error.__suppress_context__, reason)
    else:
        require(False, reason)


def _check_text(page, require):
    require((page.width, page.height) == (56, 288), "standard_text_dimensions")
    rows = (
        "#.....#", "#.....#", "#.....#", "#.....#", "#######",
        "#.....#", "#.....#", "#.....#", "#.....#",
    )
    expected = bytearray(_WHITE * _SIZE)
    for y, row in enumerate(rows, start=85):
        for x, pixel in enumerate(row, start=11):
            if pixel == "#":
                offset = (y * 56 + x) * 3
                expected[offset:offset + 3] = _BLACK
    require(page.rgb == expected, "standard_text_pixels")


def _check_markers(page, rotation, require):
    width, height = (15, 25) if rotation in (90, 270) else (25, 15)
    require((page.width, page.height) == (width, height), "standard_fractional_dimensions")

    def pixel(x, y):
        dx, dy = x - 3.25, y - 2.125
        col, row = {
            0: (dx, 7.375 - dy), 90: (dy, dx),
            180: (12.375 - dx, dy), 270: (7.375 - dy, 12.375 - dx),
        }[rotation]
        offset = (int(row * 2) * width + int(col * 2)) * 3
        return page.rgb[offset:offset + 3]

    for x, y, rgb in ((6.25, 6.125, _RED), (10.25, 6.125, _GREEN),
                      (6.25, 4.125, _BLUE), (10.25, 4.125, _WHITE)):
        require(pixel(x, y) == rgb, "standard_ordered_markers")
    require(pixel(14.75, 8.75) == _WHITE, "standard_opaque_margin")
    require(all(page.rgb[i:i + 3] != _MARK for i in range(0, len(page.rgb), 3)), "standard_crop")


def _check_native(data, require):
    with patch.dict("os.environ", {"FONTCONFIG_FILE": "/missing-synthetic-font-config"}):
        with _open(data) as document:
            require(document.page_count == 8, "standard_page_count")
            used = _SIZE + 24 * 40 + 10 * 12 + 4 * 25 * 15 + 40 * 32
            require(document.remaining.pixels == FrameBudget().pixels - used, "standard_projection")
            _check_text(_render(document, 0, pixels=_SIZE, rgb_bytes=3 * _SIZE), require)
            image = _render(document, 1)
            require((image.width, image.height) == (24, 40), "standard_image_dimensions")
            expected = (_BLUE * 12 + _RED * 12) * 20 + (_WHITE * 12 + _GREEN * 12) * 20
            require(image.rgb == expected, "standard_image_pixels")
            blank = _render(document, 2)
            require((blank.width, blank.height, blank.rgb) == (10, 12, _WHITE * 120), "standard_blank")
            for index, rotation in enumerate((0, 90, 180, 270), start=3):
                _check_markers(_render(document, index), rotation, require)
            with patch.object(renderer.subprocess, "Popen") as launch:
                _reject(require, "standard_crop_expansion", _render, document, 7)
                _reject(require, "standard_terminal_failure", _render, document, 7)
                require(not launch.called, "standard_crop_before_poppler")


def _check_preflight(data, source, require):
    altered = source.replace(b"/Rotate 180", b"/Rotate 090", 1)
    prefix = data[:-len(source)].replace(sha256(source).digest(), sha256(altered).digest(), 1)
    inconsistent = prefix + altered
    require(altered != source, "standard_changed_source_control")
    require(isinstance(_decode(inconsistent), Frame), "standard_changed_source_frame")

    def open_only(candidate, **options):
        with _open(candidate, **options):
            pass

    with patch.object(renderer.subprocess, "Popen") as launch:
        for candidate in (data[:-1], inconsistent):
            _reject(require, "standard_inspection_denial", open_only, candidate)
        _reject(require, "standard_precancelled", open_only, data, cancelled=lambda: True)
        _reject(require, "standard_expired", open_only, data, deadline=monotonic() - 1)
        for index, options in (
            (-1, {}), (8, {}), (1, {}), (False, {}),
            (0, {"pixels": _SIZE - 1}), (0, {"rgb_bytes": 3 * _SIZE - 1}),
        ):
            with _open(data) as document:
                _reject(require, "standard_bounded_page", _render, document, index, **options)
        require(not launch.called, "standard_preflight_before_poppler")


def _check_child_output(data, source, require):
    for name, output, warnings, status in (
        ("empty", b"", b"", 0),
        ("format", _PPM.replace(b"P6", b"P5", 1), b"", 0),
        ("dimensions", _PPM.replace(b"56 288", b"55 288", 1), b"", 0),
        ("whitespace", _PPM.replace(b"56 288", b"56\t288", 1), b"", 0),
        ("sample", _PPM.replace(b"255\n", b"254\n", 1), b"", 0),
        ("header", b"P6\n" + b"9" * 256 + b"\n255\n", b"", 0),
        ("short", _PPM[:-1], b"", 0),
        ("extra", _PPM + b"\x00", b"", 0),
        ("limit", b"\x00" * (len(_PPM) * 2), b"", 0),
        ("warning", _PPM, b"Synthetic private warning\n", 0),
        ("status", _PPM, b"", 2),
        ("file", _PPM, b"", 0),
    ):
        child = MagicMock()
        child.__enter__.return_value = child
        child.wait.return_value = child.poll.return_value = status
        scratch = None

        def launch(command, *, cwd, stdout, stderr, **kwargs):
            nonlocal scratch
            scratch = cwd
            original = Path(command[-1])
            require(original.parent == cwd and original.read_bytes() == source, "standard_snapshot")
            require(original.stat().st_mode & 0o777 == 0o400 and cwd.stat().st_mode & 0o777 == 0o700,
                    "standard_private_input")
            require(command[:6] == ["/usr/bin/pdftoppm", "-f", "1", "-l", "1", "-singlefile"],
                    "standard_fixed_tool")
            require(kwargs["shell"] is False and kwargs["start_new_session"] is True, "standard_child_isolation")
            stdout.write(output)
            stdout.flush()
            stderr.write(warnings)
            stderr.flush()
            if name == "file":
                (cwd / "unexpected").touch()
            return child

        with patch.object(renderer.subprocess, "Popen", side_effect=launch):
            with _open(data) as document:
                _reject(require, "standard_child_" + name, _render, document, 0)
        require(scratch is not None and not scratch.exists(), "standard_cleanup")


def _check_active_stop(data, require):
    for should_cancel in (False, True):
        event = Event()
        child = MagicMock(pid=12345)
        child.__enter__.return_value = child
        child.poll.return_value = None

        def launch(*args, **kwargs):
            event.set()
            return child

        def clock():
            return 101 if event.is_set() and not should_cancel else 0

        with (
            patch.object(renderer.subprocess, "Popen", side_effect=launch),
            patch.object(renderer.os, "killpg") as kill,
            patch.object(renderer, "monotonic", side_effect=clock),
        ):
            with _open(data, cancelled=lambda: should_cancel and event.is_set(), deadline=100) as document:
                _reject(require, "standard_active_stop", _render, document, 0)
            require(event.is_set() and child.wait.called, "standard_reap")
            require(kill.call_args_list == [((12345, SIGKILL), {})], "standard_kill")


def _decode(data):
    return read_frame(BytesIO(data), expected_ordinal=0, expected_document_count=1, remaining=FrameBudget())


def _check_agreement(data, require):
    locations = []

    def trace(frame, event, _arg):
        if frame.f_globals.get("__name__") == "pdf_inspector_agreement":
            if event == "exception":
                locations.append(str(frame.f_lineno))
            return trace
        return None

    prior = sys.gettrace()
    try:
        sys.settrace(trace)
        result = inspect_frame(
            BytesIO(data), expected_ordinal=0, expected_document_count=1, remaining=FrameBudget(),
        )
    finally:
        sys.settrace(prior)
    require(isinstance(result, FrameBudget), "standard_agreement_" + "_".join(locations[-6:]))


def check_standard_renderer(channel, require):
    data = channel.read(16_385)
    require(0 < len(data) <= 16_384, "standard_synthetic_frame")
    decoded = _decode(data)
    require(isinstance(decoded, Frame), "standard_frame")
    diagnostics = StringIO()
    with redirect_stdout(diagnostics), redirect_stderr(diagnostics):
        _check_agreement(data, require)
        _check_native(data, require)
        _check_preflight(data, decoded.source, require)
        _check_child_output(data, decoded.source, require)
        _check_active_stop(data, require)
    require(not diagnostics.getvalue(), "standard_no_diagnostics")
