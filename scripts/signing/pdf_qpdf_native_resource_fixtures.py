# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fixed synthetic T169 facts. Each case passes the serialized preflight."""

from hashlib import sha256
from zlib import compress

from pdf_qpdf_native_fixtures import (
    FrameBudget, decoded_fixture, initializer, page_frame, page_row,
)


CATALOG = "<< /Type /Catalog /Pages 2 0 R >>"
BRANCH = "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 72 72]"
LEAF = "<< /Type /Page /Parent 2 0 R"
FONT = "<< /Subtype /Type1 /Encoding /WinAnsiEncoding /BaseFont"
IMAGE = "/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8"


def rgb(number, width=1, height=1, *, compressed=False, extra=""):
    pixels = bytes(3 * width * height) if compressed else b"abc"
    payload = compress(pixels) if compressed else pixels
    filters = "/Filter [/FlateDecode]" if compressed else ""
    fields = f"{IMAGE} /Width {width} /Height {height} {extra} {filters}"
    body = f"<< /Length {len(payload)} {fields} >>\nstream\n{payload.decode('latin1')}\nendstream"
    record = (number << 16, 1, len(payload), len(pixels), width, height, sha256(pixels).digest())
    return body, record


def typed_maps():
    first, record1 = rgb(11)
    second, record2 = rgb(12)
    third, record3 = rgb(13)
    bodies = [
        CATALOG,
        BRANCH.replace("[3 0 R] /Count 1", "[3 0 R 4 0 R] /Count 3") + " /Resources 7 0 R >>",
        LEAF + " >>",
        "<< /Type /Pages /Parent 2 0 R /Kids [5 0 R 6 0 R] /Count 2 "
        "/Resources << /Font 8 0 R /XObject << /Only 13 0 R >> /ProcSet 10 0 R >> >>",
        "<< /Type /Page /Parent 4 0 R >>",
        "<< /Type /Page /Parent 4 0 R /Resources << >> >>",
        "<< /Font 8 0 R /XObject << /#ff 11 0 R /#80#2f 11 0 R /#7f 12 0 R >> /ProcSet 10 0 R >>",
        f"<< /#ff 9 0 R /#7f {FONT} /Courier >> /#80#2F 9 0 R >>",
        f"{FONT} /Helvetica >>",
        "[/PDF /Text /ImageB /ImageC /ImageI]",
        first, second, third,
        "[null (Synthetic) << >>]",
    ]
    fonts = {b"\xff": (9, 2), b"\x7f": (0, 1), b"\x80/": (9, 2)}
    images = {b"\xff": 11, b"\x7f": 12, b"\x80/": 11}
    pages = [page_row(number) for number in (3, 5, 6)]
    streams = (record1, record2, record3)
    bindings = {3: (fonts, images), 5: (fonts, {b"Only": 13})}
    yield "typed_resource_maps", bodies, pages, streams, bindings, (11, 12, 13)

    # T164 accepts each well-formed expectation change on the exact same bytes.
    yield "missing_image_binding", bodies, pages, streams, {
        **bindings, 3: (fonts, {b"\x7f": 12, b"\x80/": 11}),
    }, None
    yield "extra_image_binding", bodies, pages, streams, {
        **bindings, 6: ({}, {b"Only": 13}),
    }, None
    yield "changed_image_identity", bodies, pages, streams, {
        **bindings, 3: (fonts, {**images, b"\xff": 12}),
    }, None
    for name, forged in (
        ("changed_inline_sentinel", {**fonts, b"\xff": (0, 2)}),
        ("changed_base_font", {**fonts, b"\x7f": (0, 3)}),
        ("changed_resource_name", {b"\xfe": fonts[b"\xff"], b"\x80/": (9, 2), b"\x7f": (0, 1)}),
    ):
        yield name, bodies, pages, streams, {**bindings, 3: (forged, images)}, None


def shadowed_maps():
    image, expected = rgb(4)
    font = f"{FONT} /Helvetica >>"
    root = BRANCH + " /Resources << /Font << /Unused 5 0 R >> /XObject << /Hidden 4 0 R >> >> >>"
    leaf = LEAF + " /Resources << >> >>"
    page = [page_row(3)]
    bodies = [CATALOG, root, leaf, image, font]
    yield "shadowed_image", bodies, page, (expected,), {}, (4,)

    invalid_image, _ = rgb(4, extra="/Interpolate null")
    for name, case in (
        ("shadowed_font_encoding", bodies[:-1] + [font.replace("/WinAnsiEncoding", "/Synthetic")]),
        ("shadowed_font_extra", bodies[:-1] + [font.replace(">>", "/ToUnicode null >>")]),
        ("shadowed_image_explicit_null", [*bodies[:3], invalid_image, font]),
        ("shadowed_image_wrong_width", [*bodies[:3], image.replace("/Width 1", "/Width 2"), font]),
        ("shadowed_image_color_space", [*bodies[:3], image.replace("/DeviceRGB", "/DeviceGray"), font]),
        ("shadowed_image_wrong_samples", [*bodies[:3], image.replace("/BitsPerComponent 8", "/BitsPerComponent 4"), font]),
        ("shadowed_null_map", [CATALOG, root.replace("/Font << /Unused 5 0 R >>", "/Font null"), leaf, image, font]),
        ("invalid_proc_set", [CATALOG, root.replace("/Font <<", "/ProcSet [/Synthetic] /Font <<"), leaf, image, font]),
        ("cyclic_font_map", [CATALOG, root.replace("<< /Unused 5 0 R >>", "5 0 R"), leaf, image, "<< /Unused 5 0 R >>"]),
        ("contradictory_stream_roles", [CATALOG, root, leaf.replace(" /Resources", " /Contents 4 0 R /Resources"), image, font]),
        ("unclaimed_stream_role", [CATALOG, root.replace("/XObject << /Hidden 4 0 R >>", ""), leaf, image, font]),
        ("detached_resource_alias", bodies + ["[5 0 R]"]),
        ("detached_resource_dictionary", bodies + ["<< /Synthetic null >>"]),
    ):
        yield name, case, page, (expected,), {}, None


def pixel_boundary():
    image, stream = rgb(4, 4000, 1000, compressed=True)
    aliases = {f"X{i}".encode("ascii"): 4 for i in range(8)}
    dictionary = " ".join(f"/{name.decode('ascii')} 4 0 R" for name in aliases)
    leaf = LEAF + " >>"
    branch = BRANCH + f" /Resources << /XObject << {dictionary} >> >> >>"
    bodies = [CATALOG, branch, leaf, image]
    yield "mapped_pixel_limit", bodies, [page_row(3)], (stream,), {3: ({}, aliases)}, (4,)
    excess = branch.replace("/X0 4 0 R", "/Extra 4 0 R /X0 4 0 R")
    yield "mapped_pixel_excess", [CATALOG, excess, leaf, image], [page_row(3)], (stream,), {
        3: ({}, aliases),
    }, None


def alias_work_boundary():
    # T59 charges 32,736 aliases (8 uses of 4,092 names). Thirteen layout
    # objects, nine declarations, eight map lookups and two units for the
    # effective page make exactly 32,768. One additional detached scalar fails.
    shared = 11
    leaf = 10
    bodies = [CATALOG, BRANCH + f" /Resources << /Font {shared} 0 R >> >>"]
    for number in range(3, leaf):
        bodies.append(
            f"<< /Type /Pages /Parent {number - 1} 0 R /Kids [{number + 1} 0 R] /Count 1 "
            f"/Resources << /Font {shared} 0 R >> >>",
        )
    bodies.extend((
        f"<< /Type /Page /Parent {leaf - 1} 0 R /Resources << >> >>",
        "<< " + " ".join(f"/F{i} 12 0 R" for i in range(4092)) + " >>",
        f"{FONT} /Times-Roman >>",
        "0",
    ))
    yield "alias_work_limit", bodies, [page_row(leaf)], (), {}, ()
    yield "alias_work_excess", bodies + ["0"], [page_row(leaf)], (), {}, None


def stage_resource_frames(destination):
    cases = []
    names = []
    for group in (typed_maps, shadowed_maps, pixel_boundary, alias_work_boundary):
        for name, bodies, pages, streams, bindings, images in group():
            preflight, projection, wire = page_frame(bodies, pages, streams=streams, bindings=bindings)
            cases.append(decoded_fixture(name, preflight.frame, projection, wire, preflight, FrameBudget()))
            expected = initializer(images) if images is not None else "{}"
            allow = str(images is not None).lower()
            names.append(f"    {{&{name}, {allow}, {expected}}},")
    cases.extend(("ResourceControl const resource_controls[] = {", *names, "};", ""))

    _, bodies, pages, _, _, _ = next(alias_work_boundary())
    for ordinal in range(3):
        preflight, projection, wire = page_frame(bodies, pages, ordinal=ordinal, document_count=3)
        cases.append(decoded_fixture(
            f"alias_work_slot_{ordinal}", preflight.frame, projection, wire, preflight, FrameBudget(),
        ))
    destination.write_text("\n".join(cases), encoding="ascii")
