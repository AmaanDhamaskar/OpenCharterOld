# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fixed synthetic payload controls with independent T99 and T139 evidence."""

from hashlib import sha256
from zlib import compress, compressobj

from pdf_qpdf_native_fixtures import FrameBudget, decoded_fixture, page_frame, page_row
from pdf_qpdf_native_resource_fixtures import BRANCH, CATALOG, LEAF, rgb, shadowed_maps
from pdf_qpdf_native_syntax_fixtures import syntax_bodies, syntax_cases

MIB = 1024 * 1024
PLAIN = b"q\nQ\n"
FLATE = compress(PLAIN)


def payload(number, raw, *, filter="", decoded=None, claim=None):
    if decoded is None:
        decoded = raw
    length, digest = claim if claim is not None else (len(decoded), sha256(decoded).digest())
    body = f"<< /Length {len(raw)} {filter} >>\nstream\n{raw.decode('latin1')}\nendstream"
    return body, (number << 16, 0, len(raw), length, 0, 0, digest)


def slot(name, streams, *, hidden=None, ordinal=0, count=1, occurrences=None):
    ids = tuple(record[0] >> 16 for _, record in streams) if occurrences is None else occurrences
    references = " ".join(f"{identity} 0 R" for identity in ids)
    leaf = LEAF + f" /Resources << >> /Contents [{references}] >>"
    branch = BRANCH if hidden is None else BRANCH + " /Resources << /XObject << /Hidden 7 0 R >> >>"
    all_streams = streams if hidden is None else (*streams, hidden)
    bodies = [CATALOG, branch + " >>", leaf, *(body for body, _ in all_streams)]
    facts = [record for _, record in all_streams]
    preflight, projection, wire = page_frame(
        bodies, [page_row(3)], streams=facts, contents={3: ids},
        ordinal=ordinal, document_count=count,
    )
    return decoded_fixture(name, preflight.frame, projection, wire, preflight, FrameBudget())


def repeated_content(size):
    # Keep the encoded source and one fixed-size slab during generation.
    slab = b" " * (64 * 1024)
    encoder = compressobj()
    digest = sha256()
    parts = []
    while size:
        chunk = slab[:size]
        size -= len(chunk)
        digest.update(chunk)
        parts.append(encoder.compress(chunk))
    parts.append(encoder.flush())
    return b"".join(parts), digest.digest()


def content_forms():
    page_numbers = tuple(range(3, 10))
    kids = " ".join(f"{number} 0 R" for number in page_numbers)
    root = BRANCH.replace("[3 0 R] /Count 1", f"[{kids}] /Count 7")
    root += " /Resources << /XObject << /Hidden 14 0 R >> >> >>"
    leaf = LEAF + " /Resources << >>"
    plain, plain_record = payload(10, PLAIN)
    flate, flate_record = payload(11, FLATE, filter="/Filter /FlateDecode", decoded=PLAIN)
    hidden, image_record = rgb(14, compressed=True)
    bodies = [
        CATALOG, root,
        leaf + " /Contents 10 0 R >>",
        leaf + " >>",
        leaf + " /Contents [] >>",
        leaf + " /Contents 12 0 R >>",
        leaf + " /Contents [10 0 R 11 0 R 10 0 R] >>",
        leaf + " /Contents 13 0 R >>",
        leaf + " /Contents 13 0 R >>",
        plain, flate, "[]", "[11 0 R 10 0 R 11 0 R]", hidden,
    ]
    ordered = {3: (10,), 7: (10, 11, 10), 8: (11, 10, 11), 9: (11, 10, 11)}
    for name, claims in (
        ("original_content_forms", ordered),
        ("crossed_content_order", {**ordered, 8: (10, 11, 11)}),
        ("crossed_content_repeat", {**ordered, 9: (11, 10, 10)}),
        ("crossed_content_page", {**ordered, 3: (), 4: (10,)}),
    ):
        preflight, projection, wire = page_frame(
            bodies, [page_row(number) for number in page_numbers],
            streams=(plain_record, flate_record, image_record), contents=claims,
        )
        yield decoded_fixture(name, preflight.frame, projection, wire, preflight, FrameBudget())


def stage_payload_frames(destination):
    direct_filter = "/Filter /FlateDecode"
    array_filter = "/Filter [/FlateDecode]"
    controls = list(content_forms())

    def add(name, streams, **kwargs):
        controls.append(slot(name, streams, **kwargs))

    plain = payload(4, PLAIN)
    compressed = payload(5, FLATE, filter=direct_filter, decoded=PLAIN)
    empty = payload(6, b"")
    hidden = rgb(7, compressed=True)
    add("mixed_payloads", (plain, compressed, empty), hidden=hidden)
    for ordinal in range(3):
        add(f"content_limit_slot_{ordinal}", (plain, compressed, empty), ordinal=ordinal, count=3)
    add("empty_flate", (payload(4, compress(b""), filter=array_filter, decoded=b""),))
    add("changed_serialized_data", (payload(4, b"q\nq\n", decoded=PLAIN),))

    wrong_digest = bytearray(sha256(PLAIN).digest())
    wrong_digest[-1] ^= 1
    add("changed_digest_tail", (payload(4, PLAIN, claim=(len(PLAIN), wrong_digest)),))

    other = b"q Q\n"
    add("valid_payload_claims", (plain, payload(5, compress(other), filter=array_filter, decoded=other)))
    add("crossed_payload_claims", (
        payload(4, PLAIN, decoded=other),
        payload(5, compress(other), filter=array_filter, decoded=PLAIN),
    ))
    hidden_body, hidden_record = hidden
    add("changed_shadowed_digest", (plain, compressed, empty), hidden=(
        hidden_body, (*hidden_record[:-1], sha256(b"abc").digest()),
    ))

    smaller = compressobj(wbits=9)
    dictionary = compressobj(zdict=b"synthetic")
    for name, data, decoded in (
        ("flate_missing_frame", b"", b""),
        ("flate_bad_header", b"\x78\x00" + FLATE[2:], PLAIN),
        ("flate_smaller_history", smaller.compress(PLAIN) + smaller.flush(), PLAIN),
        ("flate_preset_dictionary", dictionary.compress(PLAIN) + dictionary.flush(), PLAIN),
        ("flate_bad_checksum", FLATE[:-1] + bytes([FLATE[-1] ^ 1]), PLAIN),
        ("flate_truncated", FLATE[:-1], PLAIN),
        ("flate_trailing", FLATE + b"x", PLAIN),
        ("flate_second_member", FLATE + compress(b""), PLAIN),
        ("flate_trailing_chunk", compress(b" " * 1013, level=0) + b"x", b" " * 1013),
        ("flate_output_excess", FLATE, PLAIN[:-1]),
        ("flate_output_short", FLATE, PLAIN + b" "),
    ):
        add(name, (payload(4, data, filter=direct_filter, decoded=decoded),))

    raw, digest = repeated_content(16 * MIB)
    at_limit = (16 * MIB, digest)
    first = payload(4, raw, filter=direct_filter, claim=at_limit)
    second = payload(5, raw, filter=array_filter, claim=at_limit)
    add("repeated_decode_limit", (first,), occurrences=(4, 4))
    for ordinal in range(3):
        add(f"decoded_limit_slot_{ordinal}", (first, second), ordinal=ordinal, count=3)
    excess, _ = repeated_content(16 * MIB + 1)
    add("decoded_stream_overflow", (payload(4, excess, filter=direct_filter, claim=at_limit),))

    _, bodies, pages, streams, bindings, _ = next(shadowed_maps())
    preflight, projection, wire = page_frame(
        bodies, pages, streams=streams, bindings=bindings, ordinal=1, document_count=2,
    )
    controls.append(decoded_fixture(
        "ordered_shadowed_slot", preflight.frame, projection, wire, preflight, FrameBudget(),
    ))

    warning = payload(4, b"/#00 Do\n")
    add("set_late_warning", (warning,), ordinal=1, count=2)

    syntax_rows = []
    for name, streams, accepted, _ in syntax_cases():
        records = tuple((i << 16, 0, len(raw), len(decoded), 0, 0, sha256(decoded).digest())
                        for i, (raw, decoded) in enumerate(streams, 4))
        ids = tuple(range(4, 4 + len(streams)))
        preflight, projection, wire = page_frame(
            syntax_bodies(streams), [page_row(3)], streams=records, contents={3: ids},
        )
        controls.append(decoded_fixture(name, preflight.frame, projection, wire, preflight, FrameBudget()))
        syntax_rows.append(f"    {{&{name}, {'true' if accepted else 'false'}}},")
    controls.extend(("std::pair<FrameFixture const*, bool> const syntax_cases[] = {", *syntax_rows, "};"))
    destination.write_text("\n".join(controls), encoding="ascii")
