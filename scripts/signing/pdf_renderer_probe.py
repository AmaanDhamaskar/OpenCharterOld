"""Offline checks of the exact tools using only fixed synthetic PDF controls."""

from importlib import metadata
from pathlib import Path
import os
import re
import resource
import socket
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_pins import (
    CPYTHON, LXML_EXCLUDED_STYLESHEETS, LXML_SCHEMA, LXML_SKELETON, LXML_SKELETON_STYLESHEETS,
    QPDF, VERSIONS,
)
from pdf_inspector_probe import MALFORMED, WARNINGS, fixture, inspect


QPDF_CLI = "/opt/qpdf/bin/qpdf"
POPPLER = "/usr/bin/pdftoppm"
FONT_LIST = "/usr/bin/fc-list"
FONT_DIR = Path("/usr/share/fonts/opentype/urw-base35")
FONTS = (
    ("Courier", "NimbusMonoPS-Regular"), ("Courier-Bold", "NimbusMonoPS-Bold"),
    ("Courier-Oblique", "NimbusMonoPS-Italic"), ("Courier-BoldOblique", "NimbusMonoPS-BoldItalic"),
    ("Helvetica", "NimbusSans-Regular"), ("Helvetica-Bold", "NimbusSans-Bold"),
    ("Helvetica-Oblique", "NimbusSans-Italic"), ("Helvetica-BoldOblique", "NimbusSans-BoldItalic"),
    ("Times-Roman", "NimbusRoman-Regular"), ("Times-Bold", "NimbusRoman-Bold"),
    ("Times-Italic", "NimbusRoman-Italic"), ("Times-BoldItalic", "NimbusRoman-BoldItalic"),
    ("Symbol", "StandardSymbolsPS"), ("ZapfDingbats", "D050000L"),
)
TEXT_WIDTH = 56
TEXT_HEIGHT = 288
# Top-left pixel offsets and fixed masks from the pinned Poppler/URW profile.
# With antialiasing disabled, each # is black and all other pixels are white.
TEXT_MASKS = (
    (11, 7, (  # Courier
        "##.##.", "#...#.", "#...#.", "#####.",
        "#...#.", "#...#.", "##.###",
    )),
    (10, 27, (  # Courier-Bold
        ".##.###", ".#...#.", ".#...#.", ".#####.",
        ".#...#.", ".#...#.", "###.###",
    )),
    (11, 47, (  # Courier-Oblique
        ".##..##", ".#...#.", ".#...#.", ".#####.",
        ".#..#..", "#...#..", "##.###.",
    )),
    (10, 67, (  # Courier-BoldOblique
        "..######", "..##..#.", "..#...#.", "..#####.",
        "..#..##.", ".##..#..", "###.###.",
    )),
    (11, 85, (  # Helvetica
        "#.....#", "#.....#", "#.....#", "#.....#", "#######",
        "#.....#", "#.....#", "#.....#", "#.....#",
    )),
    (11, 105, (  # Helvetica-Bold
        "##...##", "##...##", "##...##", "##...##", "#######",
        "##...##", "##...##", "##...##", "##...##",
    )),
    (11, 125, (  # Helvetica-Oblique
        "..#....##", "..#....#.", ".##....#.", ".#.....#.", ".#######.",
        ".#....#..", ".#....#..", "#.....#..", "#.....#..",
    )),
    (11, 145, (  # Helvetica-BoldOblique
        "..#....##", ".##....#.", ".##...##.", ".##...##.", ".#######.",
        ".#....##.", "##....#..", "##...##..", "##...##..",
    )),
    (11, 166, (  # Times-Roman
        "##...##", "##...#.", "##...#.", "##...#.",
        "######.", "##...#.", "##...#.", "##...##",
    )),
    (11, 186, (  # Times-Bold
        "##...##", "##...##", "##...##", "##...##",
        "#######", "##...##", "##...##", "##...##",
    )),
    (11, 206, (  # Times-Italic
        ".##...##", ".##...#.", ".#....#.", ".#...##.",
        ".#####..", "#....#..", "#....#..", "#...##..",
    )),
    (10, 226, (  # Times-BoldItalic
        "..##...##", "..##...##", "..##..##.", "..#...##.",
        ".#######.", ".##...#..", ".##..##..", "##...##..",
    )),
    (11, 246, (  # Symbol
        "..#....", "..##...", "..##...", ".#.##..",
        ".#..#..", "#.####.", "#....#.", "#....##",
    )),
    (10, 267, (  # ZapfDingbats
        "###........", ".##........", "...#.......",
        "....#######", "####.#.....", "###...#....",
    )),
)
MIB = 1024 * 1024
MAX_DIAGNOSTIC = 8192


class ProbeFailure(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise ProbeFailure(reason)


def check_isolation():
    status = dict(line.split(":\t", 1) for line in Path("/proc/self/status").read_text().splitlines() if ":\t" in line)
    require(os.getuid() == os.getgid() == 65532, "identity")
    require(status["NoNewPrivs"] == "1" and status["Seccomp"] == "2", "privileges")
    require(all(int(status[field], 16) == 0 for field in ("CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb")), "capabilities")
    require(os.statvfs("/").f_flag & os.ST_RDONLY, "runtime_writable")
    scratch = os.statvfs("/tmp")
    require(scratch.f_blocks * scratch.f_frsize == 16 * MIB, "scratch_limit")
    require(Path("/tmp").stat().st_mode & 0o777 == 0o700, "scratch_permissions")
    require(socket.if_nameindex() == [(1, "lo")], "network")
    with socket.socket() as probe:
        require(probe.connect_ex(("192.0.2.1", 9)) != 0, "network")

    cgroup = Path("/sys/fs/cgroup")
    expected = {"pids.max": "24", "memory.max": str(512 * MIB), "memory.swap.max": "0", "cpu.max": "100000 100000"}
    require(all((cgroup / name).read_text().strip() == value for name, value in expected.items()), "cgroup_limits")
    limits = (
        (resource.RLIMIT_CPU, 12), (resource.RLIMIT_FSIZE, MIB),
        (resource.RLIMIT_NOFILE, 64), (resource.RLIMIT_CORE, 0),
    )
    require(all(resource.getrlimit(kind) == (value, value) for kind, value in limits), "process_limits")
    resource.setrlimit(resource.RLIMIT_AS, (768 * MIB, 768 * MIB))


def run_tool(command, work, *, seconds=5, expected=0, allow_stderr=False, env=None):
    # Regular files inherit the hard file-size limit, including unexpected native output.
    with tempfile.TemporaryFile(dir=work) as stdout, tempfile.TemporaryFile(dir=work) as stderr:
        try:
            outcome = subprocess.run(
                command, cwd=work, env=env, stdin=subprocess.DEVNULL, stdout=stdout,
                stderr=stderr, timeout=seconds, check=False,
            )
        except FileNotFoundError as error:
            raise ProbeFailure("missing_tool") from error
        except subprocess.TimeoutExpired as error:
            raise ProbeFailure("tool_timeout") from error
        if max(stdout.tell(), stderr.tell()) > MAX_DIAGNOSTIC:
            raise ProbeFailure("tool_output_limit")
        require(outcome.returncode == expected, "tool_exit")
        require(allow_stderr or stderr.tell() == 0, "tool_warning")
        stdout.seek(0)
        return stdout.read(MAX_DIAGNOSTIC)


def rejects(reason, operation, *args, **kwargs):
    try:
        operation(*args, **kwargs)
    except ProbeFailure as error:
        require(str(error) == reason, "wrong_negative_result")
    else:
        raise ProbeFailure("missing_negative_result")


def check_limits(work):
    rejects("missing_tool", run_tool, ["/opt/probe/missing-pdftoppm"], work)
    rejects("tool_timeout", run_tool, ["/usr/bin/sleep", "3"], work, seconds=0.25)
    rejects(
        "tool_output_limit", run_tool,
        ["/usr/bin/head", "-c", str(MIB + 1), "/dev/zero"], work,
    )


def check_versions(work):
    require(sys.version_info[:3] == CPYTHON, "python_version")
    require(sys.prefix == "/opt/inspector" and sys.prefix != sys.base_prefix, "python_origin")
    installed = {item.metadata["Name"].lower(): item.version for item in metadata.distributions()}
    require(installed == VERSIONS, "wheel_versions")
    import packaging
    import pikepdf
    from lxml import etree
    from PIL import _imaging
    site = Path("/opt/inspector/lib/python3.14/site-packages")
    require(all(Path(module.__file__).resolve().is_relative_to(site) for module in (
        packaging, pikepdf, etree, _imaging,
    )), "wheel_origin")
    expected_lib = site / Path("/opt/probe/qpdf-library").read_text().strip()
    libraries = {
        Path(line.split(maxsplit=5)[-1])
        for line in Path("/proc/self/maps").read_text().splitlines()
        if "/libqpdf" in line
    }
    require(libraries == {expected_lib}, "pikepdf_qpdf_origin")
    require(pikepdf.__version__ == VERSIONS["pikepdf"] and pikepdf.__libqpdf_version__ == QPDF, "pikepdf_version")
    require(etree.LIBXML_VERSION == (2, 14, 6) and etree.LIBXSLT_VERSION == (1, 1, 43), "lxml_native_versions")
    require(not any(any(site.rglob(name)) for name in LXML_EXCLUDED_STYLESHEETS), "excluded_lxml_resources")
    schema = (site / LXML_SCHEMA).read_bytes()
    require(
        b"ISO/IEC 2015" in schema and b"Permission is hereby granted" in schema
        and b"THIS SCHEMA HAS BEEN MODIFIED" in schema,
        "lxml_schema_notice",
    )
    for name in LXML_SKELETON_STYLESHEETS:
        stylesheet = (site / LXML_SKELETON / name).read_bytes().lower()
        require(b"copyright" in stylesheet and b"permission is" in stylesheet, "lxml_skeleton_notice")
    require(run_tool([QPDF_CLI, "--version"], work).splitlines()[0] == f"qpdf version {QPDF}".encode(), "qpdf_version")
    inventory = dict(line.split("\t")[:2] for line in Path("/usr/share/doc/renderer-packages.tsv").read_text().splitlines())
    for package in ("poppler-utils", "poppler-data", "fontconfig", "fonts-urw-base35"):
        version = inventory[package]
        require(re.fullmatch(r"[0-9A-Za-z.+:~\-]+", version), "package_version")
        print(f"Debian package {package} {version}.", flush=True)
    return pikepdf


def page(media, crop, rotation, resources, content, extra=()):
    objects = (
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        f"<< /Type /Page /Parent 2 0 R /MediaBox [{media}] /CropBox [{crop}] /Rotate {rotation}"
        " /Contents 4 0 R /Resources ".encode() + resources + b" >>",
        stream(b"", content),
        *extra,
    )
    pdf = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(f"{number} 0 obj\n".encode() + body + b"\nendobj\n")
    size = len(objects) + 1
    xref = len(pdf)
    pdf.extend(f"xref\n0 {size}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        pdf.extend(f"{offset:010d} 00000 n \n".encode())
    pdf.extend(f"trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return bytes(pdf)


def stream(attributes, data):
    return b"<< " + attributes + f" /Length {len(data)} >>\nstream\n".encode() + data + b"\nendstream"


def text_pdf(*, latin_glyph="H"):
    fonts = []
    resources = []
    rows = []
    for index, (name, _) in enumerate(FONTS):
        resources.append(f"/F{index} {index + 5} 0 R")
        fonts.append(f"<< /Type /Font /Subtype /Type1 /BaseFont /{name} >>".encode())
        glyph = "A" if name == "Symbol" else "!" if name == "ZapfDingbats" else latin_glyph
        rows.append(f"BT /F{index} 6 Tf 1 0 0 1 5 {137 - index * 10} Tm ({glyph}) Tj ET\n")
    return page(
        "0 0 28 144", "0 0 28 144", 0, f"<< /Font << {' '.join(resources)} >> >>".encode(),
        "".join(rows).encode(), fonts,
    )


RED = b"\xff\x00\x00"
GREEN = b"\x00\xff\x00"
BLUE = b"\x00\x00\xff"
WHITE = b"\xff\xff\xff"
BLACK = b"\x00\x00\x00"


def image_pdf():
    image = stream(
        b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8",
        RED + GREEN + BLUE + WHITE,
    )
    return page(
        "0 0 22 12", "2 0 22 12", 90, b"<< /XObject << /I 5 0 R >> >>",
        b"q 20 0 0 12 2 0 cm /I Do Q\n", (image,),
    )


def raster(document, work, width, height):
    prefix = work / "surface"
    output = prefix.with_suffix(".ppm")
    run_tool([
        POPPLER, "-r", "144", "-cropbox", "-singlefile", "-aa", "no", "-aaVector", "no",
        document, prefix,
    ], work)
    header = f"P6\n{width} {height}\n255\n".encode()
    require(output.stat().st_size == len(header) + width * height * 3, "raster_size")
    pixels = output.read_bytes()
    output.unlink()
    require(pixels.startswith(header), "raster_header")
    return pixels[len(header):]


def check_font_mapping(document, work, env=None):
    paths = run_tool([FONT_LIST, "-f", "%{file}\n"], work, env=env)
    expected = {FONT_DIR / f"{file}.otf" for _, file in FONTS}
    available = {Path(os.fsdecode(path)) for path in paths.splitlines()}
    require(expected <= available and all(path.parent == FONT_DIR for path in available), "font_inventory")
    selection = run_tool(["/usr/bin/pdffonts", "-subst", document], work, env=env)
    actual = {
        Path(os.fsdecode(fields[-1]))
        for line in selection.splitlines()[2:] if (fields := line.split())
    }
    require(actual == expected and len(selection.splitlines()[2:]) == len(FONTS), "font_mapping")
    for row, (name, font) in zip(selection.splitlines()[2:], FONTS, strict=True):
        require(row.split()[0] == name.encode() and row.split()[-1] == os.fsencode(FONT_DIR / f"{font}.otf"), "font_mapping")


def check_text_pixels(pixels):
    expected = bytearray(WHITE * TEXT_WIDTH * TEXT_HEIGHT)
    for x, y, rows in TEXT_MASKS:
        for row_index, row in enumerate(rows, start=y):
            for column, pixel in enumerate(row, start=x):
                if pixel == "#":
                    start = (row_index * TEXT_WIDTH + column) * 3
                    expected[start:start + 3] = BLACK
    require(pixels == expected, "text_pixels")


def check_text(document, work):
    check_font_mapping(document, work)
    absent = work / "fontless.conf"
    absent.write_text(
        '<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">'
        '<fontconfig><dir>/opt/probe/no-fonts</dir><cachedir>/tmp/fontconfig</cachedir></fontconfig>',
        encoding="ascii",
    )
    rejects("font_inventory", check_font_mapping, document, work, {**os.environ, "FONTCONFIG_FILE": str(absent)})
    pixels = raster(document, work, TEXT_WIDTH, TEXT_HEIGHT)
    check_text_pixels(pixels)

    wrong_glyph = work / "wrong-glyph.pdf"
    wrong_glyph.write_bytes(text_pdf(latin_glyph="M"))
    check_font_mapping(wrong_glyph, work)
    wrong_pixels = raster(wrong_glyph, work, TEXT_WIDTH, TEXT_HEIGHT)
    rejects("text_pixels", check_text_pixels, wrong_pixels)

    # Fill the Helvetica glyph's bounding box while preserving its placement.
    block = bytearray(pixels)
    x, y, rows = TEXT_MASKS[4]
    width = len(rows[0])
    for row in range(y, y + len(rows)):
        start = (row * TEXT_WIDTH + x) * 3
        block[start:start + width * 3] = BLACK * width
    rejects("text_pixels", check_text_pixels, block)


def check_native_syntax_differential(pikepdf, work):
    from pdf_qpdf_native_syntax_fixtures import classic_pdf, syntax_bodies, syntax_cases

    document = work / "native-syntax-control.pdf"
    for _, streams, _, cli_status in syntax_cases():
        source = classic_pdf(syntax_bodies(streams))
        require(inspect(pikepdf, source) == (WARNINGS if cli_status == 3 else 0), "native_syntax_pikepdf")
        document.write_bytes(source)
        run_tool([QPDF_CLI, "--suppress-recovery", "--check", document],
                 work, expected=cli_status, allow_stderr=cli_status == 3)
    document.unlink()
    print("Pinned independent PDF syntax differential controls passed.")


def check_pdfs(pikepdf, work):
    document = work / "control.pdf"
    for kind, status, cli_status in (("malformed", MALFORMED, 2), ("warning", WARNINGS, 3)):
        data = fixture(kind)
        document.write_bytes(data)
        require(inspect(pikepdf, data) == status, "pikepdf_negative_control")
        run_tool([QPDF_CLI, "--suppress-recovery", "--check", document], work, expected=cli_status, allow_stderr=True)
    for pdf, check in (
        (text_pdf(), check_text),
        (image_pdf(), check_image),
    ):
        document.write_bytes(pdf)
        require(inspect(pikepdf, pdf) == 0, "pikepdf_static_control")
        run_tool([QPDF_CLI, "--suppress-recovery", "--check", document], work)
        check(document, work)


def check_image(document, work):
    pixels = raster(document, work, 24, 40)
    expected = (BLUE * 12 + RED * 12) * 20 + (WHITE * 12 + GREEN * 12) * 20
    require(pixels == expected, "image_pixels")


def main():
    try:
        check_isolation()
        os.umask(0o077)
        if sys.argv[1:] == ["--standard-render-control"]:
            from pdf_renderer_controls import check_standard_renderer
            from pdf_standard_renderer import RasterFailure

            try:
                check_standard_renderer(sys.stdin.buffer, require)
            except RasterFailure:
                raise ProbeFailure("standard_renderer_unavailable") from None
            print("Offline standard PDF render controls passed.")
            return 0
        if len(sys.argv) > 1:
            require(
                len(sys.argv) == 3
                and sys.argv[1] == "--frame-control"
                and sys.argv[2] in ("0", "1", "2", "3", "4", "5"),
                "frame_control",
            )
            from pdf_inspector_frame_controls import check_detached_values, check_frame_control, check_shared_resources

            if sys.argv[2] in ("2", "3", "4"):
                check_shared_resources(sys.stdin.buffer, require)
            elif sys.argv[2] == "5":
                check_detached_values(sys.stdin.buffer, require)
            else:
                check_frame_control(sys.stdin.buffer, int(sys.argv[2]), require)
            print("Offline PDF inspector frame control passed.")
            print("Offline PDF inspector agreement control passed.")
            return 0
        with tempfile.TemporaryDirectory(prefix="renderer-", dir="/tmp") as work:
            work = Path(work)
            pikepdf = check_versions(work)
            check_limits(work)
            check_pdfs(pikepdf, work)
            check_native_syntax_differential(pikepdf, work)
    except ProbeFailure as error:
        print(f"Renderer check failed ({error}).", file=sys.stderr)
        return 1
    except (OSError, ImportError, KeyError, ValueError, IndexError):
        print("Renderer check failed (runtime_prerequisite).", file=sys.stderr)
        return 1
    print("Offline renderer identity, limits, strict inspection, Base 14 glyph masks, wrong-raster denials and RGB image control passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
