# SPDX-License-Identifier: AGPL-3.0-or-later
"""Exercise the shared serialized preflight on fixed synthetic T94 frames."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryFile


_PYTHON = "/opt/python/bin/python3.14"
_LOCAL_MODULES = {"pdf_inspector_frame", "pdf_inspector_preflight"}
_MAX_FIXTURE = 524_288


def put(frame, offset, value, size=2):
    return frame[:offset] + value.to_bytes(size, "big") + frame[offset + size:]


def rebuilt_source(source, old, new):
    """Rewrite a small synthetic source and regenerate its classic xref."""
    body, trailer = source.split(b"\nxref\n", 1)
    body = (body + b"\n").replace(old, new, 1)
    offsets = sorted(
        (int(match[1]), match.start())
        for match in re.finditer(rb"(?m)^([1-9][0-9]*) 0 obj\n", body)
    )
    rows = b"".join(f"{offset:010d} 00000 n \n".encode() for _, offset in offsets)
    fields = trailer.split(b"trailer\n", 1)[1].split(b"startxref\n", 1)[0]
    return (
        body + f"xref\n0 {len(offsets) + 1}\n0000000000 65535 f \n".encode()
        + rows + b"trailer\n" + fields + f"startxref\n{len(body)}\n%%EOF".encode()
    )


def bind_source(frame, source):
    offset = 20 + int.from_bytes(frame[12:16], "big")
    return put(frame[:offset], 16, len(source), 4)[:24] + sha256(source).digest() + frame[56:offset] + source


def preflight_denials(source):
    # These inert controls carry no secondary stream or incremental payload.
    trailer = b"/Root 1 0 R"
    candidates = [
        source.replace(trailer, trailer + b" " + fields, 1)
        for fields in (
            b"/XRefStm 0", b"/X#52efStm 0", b"/Prev 0", b"/Encrypt 1 0 R",
            b"/R#6fot 1 0 R", b"/Unknown null", b"/ID [1 0 R (synthetic)]",
        )
    ]
    candidates.extend((
        source.replace(b"0000000000 65535 f ", b"0000000000 00000 f ", 1),
        source.replace(b"trailer\n", b"trailer\n<< >>\n", 1),
        rebuilt_source(source, b"/Type /Catalog", b"/Type /XR#65f"),
        rebuilt_source(source, b"/Type /Catalog", b"/Type /ObjStm"),
        rebuilt_source(source, b"/Type /Catalog", b"/Type /Catalog /Linearized 1"),
        rebuilt_source(source, b"/Type /Catalog", b"/Type /Catalog /T#79pe /Catalog"),
        rebuilt_source(source, b"/Pages 2 0 R", b"/Pages 99 0 R"),
    ))
    return candidates


def check_preflight_process(frame, control, require):
    # The child inherits the renderer container's isolation and hard file limit.
    with TemporaryFile() as stdout, TemporaryFile() as stderr:
        try:
            outcome = subprocess.run(
                [_PYTHON, "-IBS", "-W", "error", str(Path(__file__).resolve()), control],
                cwd="/tmp", env={"LD_LIBRARY_PATH": "/opt/python/lib", "LC_ALL": "C"},
                input=frame, stdout=stdout, stderr=stderr, timeout=8, check=False,
            )
        except (OSError, subprocess.SubprocessError):
            outcome = None
        require(stdout.tell() == stderr.tell() == 0, "preflight_diagnostics")
        require(outcome is not None and outcome.returncode == 0, "preflight_process")


class _StandardImports:
    blocked = False

    def find_spec(self, fullname, path=None, target=None):
        if fullname.partition(".")[0] not in sys.stdlib_module_names and fullname not in _LOCAL_MODULES:
            self.blocked = True
            raise ImportError
        return None


class _BrokenChannel(BytesIO):
    def readinto(self, target):
        raise OSError("private synthetic channel failure")


def _require(condition):
    if not condition:
        raise AssertionError


def _check_environment(guard):
    _require(sys.flags.isolated and sys.flags.no_site and sys.flags.dont_write_bytecode)
    _require(sys.executable == _PYTHON and sys.prefix == sys.base_prefix)
    _require("site" not in sys.modules and not guard.blocked)
    _require(not any("site-packages" in entry or "dist-packages" in entry for entry in sys.path))
    _require(all(
        name.partition(".")[0] in sys.stdlib_module_names or name in _LOCAL_MODULES or name == "__main__"
        for name in sys.modules
    ))


def _check_layout(result, control):
    from pdf_inspector_preflight import _Reference

    frame = result.frame
    _require(result.fields[b"/Root"] == _Reference(1))
    _require(result.fields[b"/Size"] == str(len(frame.objects) + 1).encode("ascii"))
    _require(set(result.values) == set(frame.objects))
    _require(set(result.payloads) == {stream.object_number for stream in frame.streams})
    for number, offset in zip(frame.objects, result.offsets, strict=True):
        _require(frame.source.startswith(f"{number} 0 obj".encode("ascii"), offset))
    for stream in frame.streams:
        start = result.payloads[stream.object_number]
        _require(frame.source[start - 8:start] == b"\nstream\n")
        _require(frame.source.startswith(b"\nendstream", start + stream.raw_length))
        if stream.role == 1:
            _require(frame.source[start:start + stream.raw_length] == b"\xff\x00\x80")
    if control == "0":
        _require(result.fields[b"/Info"] == _Reference(10))
        _require(result.values[2][b"/Resources"] == _Reference(9))
        _require(result.values[8][b"/Contents"] == [_Reference(7), _Reference(6), _Reference(7)])
        _require(result.values[9][b"/XObject"] == {b"/Im": _Reference(5), b"/Alias": _Reference(5)})
    if control == "detached":
        _require(result.values[5] == b"null")
        _require(result.values[6] == [b"null", [b"null", b"(", b"<", b"/null"], {}, b"false", b"0"])


def _check_preflight(control):
    from pdf_inspector_frame import Frame, FrameBudget, read_frame
    from pdf_inspector_preflight import _Preflight, _read_preflight

    ordinal = int(control != "0")
    budget = FrameBudget()
    denied = "pdf_inspector_unavailable"

    def read(channel, *, slot=ordinal, count=2, remaining=budget):
        return _read_preflight(
            channel, expected_ordinal=slot, expected_document_count=count, remaining=remaining,
        )

    wire = sys.stdin.buffer.read(_MAX_FIXTURE + 1)
    _require(0 < len(wire) <= _MAX_FIXTURE)
    result = read(BytesIO(wire))
    _require(isinstance(result, _Preflight))
    frame = result.frame
    expected = read_frame(BytesIO(wire), expected_ordinal=ordinal, expected_document_count=2, remaining=budget)
    _require(frame == expected)
    _check_layout(result, control)

    _require(read(BytesIO(wire), slot=1 - ordinal) == denied)
    _require(read(BytesIO(wire), count=3) == denied)
    _require(read(BytesIO(wire), remaining=budget._replace(source_bytes=len(frame.source) - 1)) == denied)
    _require(read(_BrokenChannel()) == denied)
    for altered in (wire[:-1], wire + b"\0", put(wire, 16, len(frame.source) + 1, 4)):
        _require(read(BytesIO(altered)) == denied)
    stream = frame.streams[0]
    start = result.payloads[stream.object_number]
    source = frame.source
    crossed = source[:start] + bytes([source[start] ^ 1]) + source[start + 1:]
    _require(read(BytesIO(wire[:-len(source)] + crossed)) == denied)

    if control == "1":
        # These frames still pass T99. Their serialized evidence does not agree.
        stream_start = 68 + 4 * len(frame.objects) + sum(2 + len(name) for name in frame.names)
        wrong_length = put(wire, stream_start + 5, stream.raw_length + 1, 4)
        row = f"{result.offsets[0]:010d} 00000 n ".encode("ascii")
        wrong_row = f"{result.offsets[0] + 1:010d} 00000 n ".encode("ascii")
        sources = [source + b"\nsynthetic trailing text", source.replace(row, wrong_row, 1)]
        sources.extend(preflight_denials(source))
        for altered in (wrong_length, *(bind_source(wire, item) for item in sources)):
            valid_wire = read_frame(
                BytesIO(altered), expected_ordinal=ordinal, expected_document_count=2, remaining=budget,
            )
            _require(isinstance(valid_wire, Frame) and read(BytesIO(altered)) == denied)


def _main():
    try:
        _require(len(sys.argv) == 2 and sys.argv[1] in {"0", "1", "shared", "detached"})
        guard = _StandardImports()
        _check_environment(guard)
        sys.meta_path.insert(0, guard)
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        _check_preflight(sys.argv[1])
        _check_environment(guard)
    except Exception:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(_main())
