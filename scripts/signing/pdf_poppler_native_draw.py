# SPDX-License-Identifier: AGPL-3.0-or-later
"""Check the provisional T211 fixture rasters without Pillow or pikepdf."""

from contextlib import contextmanager
import os
from pathlib import Path
import struct
import sys
import tempfile
from typing import NamedTuple

from pdf_inspector_qualification import QualificationFailure
from pdf_poppler_native_grant import (
    DENIED, FRAME_BYTES, NATIVE_OUTPUT_LIMIT, SLOTS, delivery_mounts,
    denied_dispatch, native_context, now_ms, require, run_probe,
)

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps/worker/src/signing"))
from pdf_poppler_native_raster import check_fractional_edges, read_rgb


WHITE = b"\xff\xff\xff"
COLORS = (b"\xff\0\0", b"\0\xff\0", b"\0\0\xff", b"\xff\0\xff")
FAILED = "Poppler checked raster or provisional cleanup disagreed."
NATIVE_DENIED = b"Poppler checked draw denied.\n"
NATIVE_EXPIRED = b"Poppler checked draw expired.\n"
NATIVE_MATRIX = b"Poppler checked matrix disagreed.\n"
NATIVE_CLIP = b"Poppler checked active clip disagreed.\n"
NATIVE_DISPATCH = b"Poppler checked dispatch denied with zero bitmap allocations.\n"
NATIVE_GFX = b"Poppler checked Gfx state denied with zero bitmap allocations.\n"
# Independent sample locations in PDF-space color order: BL, BR, TL, TR.
SAMPLES = (
    (90, 14, 16, ((2, 2), (2, 13), (11, 2), (11, 13))),
    (0, 14, 13, ((2, 10), (11, 10), (2, 2), (11, 2))),
    (0, 1, 1, ()),
    (180, 24, 11, ((21, 2), (2, 2), (21, 8), (2, 8))),
    (270, 8, 8, ((6, 6), (6, 2), (2, 6), (2, 2))),
)
# Inclusive pixel rectangles independently fixed by the fixture crop,
# rotation and Splash image bounds. The remaining pixels must be white.
MARKERS = (
    ((1, 1, 3, 3), (1, 12, 3, 14), (10, 1, 12, 3), (10, 12, 12, 14)),
    ((1, 9, 3, 11), (10, 9, 12, 11), (1, 1, 3, 3), (10, 1, 12, 3)),
    (),
    ((20, 1, 22, 3), (1, 1, 3, 3), (20, 7, 22, 9), (1, 7, 3, 9)),
    ((5, 5, 7, 7), (5, 1, 7, 3), (1, 5, 3, 7), (1, 1, 3, 3)),
)


class Page(NamedTuple):
    visible: tuple
    rotation: int
    pixel_width: int
    pixel_height: int
    corners: tuple

    def header(self):
        return f"P6\n{self.pixel_width} {self.pixel_height}\n255\n".encode("ascii")

    def rgb_size(self):
        return self.pixel_width * self.pixel_height * 3

    def p6_size(self):
        return len(self.header()) + self.rgb_size()


def demand(condition, message=FAILED):
    require(condition, message)


def pages_for(frame):
    demand(len(frame) == FRAME_BYTES)
    offset = 43
    pages = []
    for slot, (_, _, count) in enumerate(SLOTS):
        demand(frame[offset] == slot and struct.unpack_from(">H", frame, offset + 37)[0] == count)
        offset += 39
        for ordinal in range(1, count + 1):
            rotation, width, height, corners = SAMPLES[len(pages)]
            demand(struct.unpack_from(">H", frame, offset)[0] == ordinal
                   and struct.unpack_from(">H", frame, offset + 6)[0] == rotation
                   and struct.unpack_from(">HH", frame, offset + 216) == (width, height))
            crop = struct.unpack_from(">4d", frame, offset + 40)
            # T186 has already bound the exact binary64 words to the reviewed
            # millionths. The independent T76 raster policy uses millionths.
            visible = tuple(round(edge * 1_000_000) for edge in crop)
            pages.append(Page(visible, rotation, width, height, corners))
            offset += 221
    demand(offset == len(frame) and len(pages) == len(SAMPLES))
    return pages


def expected_pixels(page, markers):
    pixels = bytearray(WHITE * (page.pixel_width * page.pixel_height))
    for (left, top, right, bottom), color in zip(markers, COLORS[:len(markers)], strict=True):
        row = color * (right - left + 1)
        for y in range(top, bottom + 1):
            offset = 3 * (y * page.pixel_width + left)
            pixels[offset:offset + len(row)] = row
    return pixels


def checked_pixels(channel, work, pages):
    # No P6 is accepted until the sandbox exits successfully and its entire
    # provisional output has the exact approved size.
    demand(os.fstat(channel.fileno()).st_size == sum(page.p6_size() for page in pages))
    for page, markers in zip(pages, MARKERS, strict=True):
        with tempfile.TemporaryFile(dir=work) as output:
            provisional = channel.read(page.p6_size())
            demand(output.write(provisional) == page.p6_size())
            output.flush()
            del provisional
            pixels = read_rgb(output, page.header(), page.rgb_size(), demand)
            check_fractional_edges(page, pixels, lambda ok: demand(ok, "Poppler painted a partial trailing pixel."))
            if page.corners:
                for (x, y), color in zip(page.corners, COLORS, strict=True):
                    offset = 3 * (y * page.pixel_width + x)
                    demand(pixels[offset:offset + 3] == color, "Poppler corner sample disagreed.")
                demand(
                    all(pixels[index:index + 3] in (*COLORS, WHITE) for index in range(0, len(pixels), 3)),
                    "Poppler drew ink outside the qualified marker palette.",
                )
                middle = 3 * ((page.pixel_height // 2) * page.pixel_width + page.pixel_width // 2)
                demand(pixels[middle:middle + 3] == WHITE)
            else:
                demand(pixels == WHITE)
            demand(pixels == expected_pixels(page, markers), "Poppler exact RGB raster disagreed.")
            del pixels
    demand(channel.read(1) == b"")


@contextmanager
def capture(sandbox, work, context, grant, role, status):
    output = work / "provisional-p6"
    message = f"Poppler {role} raster control failed."
    try:
        with delivery_mounts(work, context, grant) as mounts:
            observed = sandbox.execute(
                f"{role}-replay" if status == 30 else role, ["/probe", role], output, message,
                seconds=15, file_limit=NATIVE_OUTPUT_LIMIT,
                options=("--env", "LD_LIBRARY_PATH=/runtime", *mounts), include_stderr=True,
            )
        if observed != status:
            # Only fixed native diagnostics can leave the private capture.
            with output.open("rb") as report:
                lines = report.read(NATIVE_OUTPUT_LIMIT + 1).splitlines()
            fixed = {
                b"Poppler bitmap allocation rejected.",
                b"Poppler bitmap allocation order disagreed.",
                b"Poppler bitmap clear count disagreed.",
                b"Poppler checked bitmap concurrency disagreed.",
                b"Poppler checked bitmap dispatch disagreed.",
                b"Poppler checked bitmap object allocated before live checks.",
                b"Poppler checked bitmap geometry disagreed.",
                b"Poppler checked bitmap release disagreed.",
                b"Poppler checked image allocation disagreed.",
                b"Poppler checked image bytes disagreed.",
                b"Poppler checked image matrix disagreed.",
                b"Poppler checked image count disagreed.",
                b"Poppler checked surface disagreed.",
                b"Poppler checked initial bitmap clip disagreed.",
                NATIVE_MATRIX.rstrip(),
                NATIVE_CLIP.rstrip(),
                b"Poppler checked image storage disagreed.",
                NATIVE_DENIED.rstrip(),
                NATIVE_EXPIRED.rstrip(),
                NATIVE_DISPATCH.rstrip(),
                NATIVE_GFX.rstrip(),
            }
            for line in lines:
                if line in fixed:
                    message += " " + line.decode("ascii")
                    break
            require(False, message)
        with output.open("rb") as report:
            demand(os.fstat(report.fileno()).st_size <= NATIVE_OUTPUT_LIMIT and context.stat().st_size == 0)
            yield report
    finally:
        output.unlink(missing_ok=True)


def qualify_checked_draw(work, sandbox, job, open_attempt):
    frame = run_probe(sandbox, work, "checked-plan", "facts", 0)
    pages = pages_for(frame)
    first_size = pages[0].p6_size()
    document_size = sum(page.p6_size() for page in pages[:SLOTS[0][2]])
    all_size = sum(page.p6_size() for page in pages)
    demand(0 < first_size < document_size < all_size < NATIVE_OUTPUT_LIMIT)

    def exercise(attempt, role, status=0, prefix=0, diagnostic=b""):
        def dispatch(grant):
            with native_context(work, attempt.context) as context:
                with capture(sandbox, work, context, grant, role, status) as report:
                    if role == "checked-draw":
                        demand(now_ms() < attempt.deadline)
                        checked_pixels(report, work, pages)
                        demand(now_ms() < attempt.deadline)
                    elif role == "checked-extra":
                        try:
                            checked_pixels(report, work, pages)
                        except QualificationFailure:
                            demand(report.tell() == 0 and os.fstat(report.fileno()).st_size == all_size + 1)
                        else:
                            demand(False)
                    else:
                        # Prefix bytes from a failed process stay undecoded.
                        demand(os.fstat(report.fileno()).st_size == prefix + len(diagnostic))
                        report.seek(prefix)
                        demand(report.read(len(diagnostic) + 1) == diagnostic)
                if role == "checked-draw":
                    with capture(sandbox, work, context, grant, role, 30) as report:
                        demand(report.read(len(DENIED) + 1) == DENIED)
            demand(not context.exists() and not (work / "private-draw-grant").exists()
                   and not (work / "provisional-p6").exists())

        demand(attempt.consume(frame, dispatch) and not attempt.consume(frame, denied_dispatch))

    exercise(job, "checked-draw")
    for role, status, prefix, diagnostic in (
        ("checked-dispatch", 31, 0, NATIVE_DISPATCH),
        ("checked-gfx", 31, 0, NATIVE_GFX),
        ("checked-matrix", 31, 0, NATIVE_MATRIX),
        ("checked-clip-missing", 31, 0, NATIVE_CLIP),
        ("checked-clip-wrong", 31, 0, NATIVE_CLIP),
        ("checked-late", 31, first_size, NATIVE_MATRIX),
        ("checked-source", 31, document_size, NATIVE_DENIED),
        ("checked-cancel", 26, first_size, b""),
        ("checked-final-cancel", 26, all_size, b""),
        ("checked-deadline", 32, first_size, NATIVE_EXPIRED),
        ("checked-extra", 0, all_size, b""),
    ):
        # Each negative draw gets a fresh, genuinely approved whole set.
        with open_attempt() as (_, attempt):
            exercise(attempt, role, status, prefix, diagnostic)
    print("Poppler checked all five provisional P6 pages, exact RGB pixels, crop edges and buffer releases.")
    print("Poppler rejected changed dispatch and Gfx state with zero bitmap allocations.")
    print("Poppler rejected replay, wrong matrix or clip, changed source, extra bytes, late failure and cancellation.")
    print("Poppler discarded page one when a normal checkpoint rejected the original expired grant.")
    return frame
