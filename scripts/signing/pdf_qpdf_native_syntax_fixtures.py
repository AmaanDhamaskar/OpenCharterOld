# SPDX-License-Identifier: AGPL-3.0-or-later
"""Identical bounded PDFs for native and independent syntax controls."""

PLAIN = b"q\nQ\n"
FLATE = bytes.fromhex("7801010400fbff710a510a029200d7")


def classic_pdf(bodies):
    source = bytearray(b"%PDF-1.4\n")
    offsets = ["0000000000 65535 f "]
    for number, body in enumerate(bodies, 1):
        offsets.append(f"{len(source):010d} 00000 n ")
        source.extend(f"{number} 0 obj\n{body}\nendobj\n".encode("latin1"))
    lines = ["xref", f"0 {len(offsets)}", *offsets, "trailer",
             f"<< /Size {len(offsets)} /Root 1 0 R >>", "startxref", str(len(source)), "%%EOF", ""]
    source.extend("\n".join(lines).encode("ascii"))
    return bytes(source)


def syntax_cases():
    # Each tuple pairs inputs with their native verdict and CLI status. The
    # independent tools accept arbitrary operators, including the split words.
    return (
        ("syntax_ordered", ((b"", b""), (PLAIN, PLAIN), (FLATE, PLAIN), (b"", b""), (b"", b"")), True, 0),
        ("syntax_empty", (), True, 0),
        ("syntax_split_word", ((b"B", b"B"), (b"T\n", b"T\n")), False, 0),
        ("syntax_profile_difference", ((b"BX\nEX\n", b"BX\nEX\n"),), False, 0),
        ("syntax_lazy_warning", ((b"/#00 Do\n", b"/#00 Do\n"),), False, 3),
    )


def syntax_bodies(streams):
    refs = " ".join(f"{i} 0 R" for i in range(4, 4 + len(streams)))
    return [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 72 72] >>",
        f"<< /Type /Page /Parent 2 0 R /Resources << >> /Contents [{refs}] >>",
        *(stream_body(raw, decoded) for raw, decoded in streams),
    ]


def stream_body(raw, decoded):
    filter_entry = "/Filter /FlateDecode" if raw != decoded else ""
    return f"<< /Length {len(raw)} {filter_entry} >>\nstream\n{raw.decode('latin1')}\nendstream"
