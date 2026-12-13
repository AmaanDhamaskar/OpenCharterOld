"""Document parser and converter entry point, run only inside the worker sandbox."""

import io
import json
import posixpath
import re
import stat
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
import zlib
from codecs import BOM_UTF8
from pathlib import Path

import pikepdf


FILE_LIMIT = 8 * 1024 * 1024
PAGE_LIMIT = 256
PAGE_TEXT_LIMIT = 65_536
DOCUMENT_TEXT_LIMIT = 1_048_576
IMAGE_PIXEL_LIMIT = 16 * 1024 * 1024

OOXML = "http://schemas.openxmlformats.org/"
OFFICE = OOXML + "officeDocument/2006/"
PACKAGE = OOXML + "package/2006/"
CONTENT_TYPES = "{" + PACKAGE + "content-types}"
RELATIONSHIPS = "{" + PACKAGE + "relationships}"
OFFICE_REL = OFFICE + "relationships/"
MIME = "application/vnd.openxmlformats-officedocument."
REL_MIME = "application/vnd.openxmlformats-package.relationships+xml"
CORE_MIME = "application/vnd.openxmlformats-package.core-properties+xml"
FORMATS = {
    "docx": ("word/document.xml", "wordprocessingml.document", "wordprocessingml",
             "document", "Office Open XML Text", "writer"),
    "pptx": ("ppt/presentation.xml", "presentationml.presentation", "presentationml",
             "presentation", "Impress MS PowerPoint 2007 XML", "impress"),
}
OFFICE_PARTS = {
    "wordprocessingml": (
        "styles", "settings", "webSettings", "fontTable", "numbering",
        "header", "footer", "comments", "footnotes", "endnotes",
    ),
    "presentationml": ("slide", "slideMaster", "slideLayout", "presProps",
                       "viewProps", "tableStyles", "notesSlide", "notesMaster"),
}
OFFICE_TYPES = {
    MIME + family + "." + part + "+xml"
    for family, parts in OFFICE_PARTS.items()
    for part in parts
} | {MIME + name + "+xml" for name in ("theme", "extended-properties", "drawing")}
REL_TYPES = {
    OFFICE_REL + part for parts in OFFICE_PARTS.values() for part in parts
} | {
    OFFICE_REL + role for role in
    ("officeDocument", "theme", "extended-properties", "image", "drawing")
} | {PACKAGE + "relationships/metadata/core-properties"}
XML_NAMESPACES = {
    OOXML + family + "/2006/main" for family in OFFICE_PARTS
} | {
    OOXML + "drawingml/2006/" + name
    for name in ("main", "picture", "wordprocessingDrawing")
} | {
    PACKAGE + "content-types", PACKAGE + "relationships", PACKAGE + "metadata/core-properties",
    OFFICE + "extended-properties", OFFICE + "docPropsVTypes",
    OOXML + "markup-compatibility/2006",
    "http://purl.org/dc/elements/1.1/", "http://purl.org/dc/terms/",
}
ACTIVE_ELEMENTS = {
    "fldchar", "fldsimple", "instrtext", "delinstrtext",
    "hlinkclick", "hlinkhover", "hyperlink", "object", "oleobj", "control", "altchunk",
    "externallink", "externalreference", "connection", "attachedtemplate", "movie", "sound",
}
PART_NAME = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*")
XML_DECLARATION = re.compile(rb"<\?xml[ \t\r\n][^?]*\?>")
XML_ENCODING = re.compile(rb"""[ \t\r\n]encoding[ \t\r\n]*=[ \t\r\n]*(['"])([^'"]*)\1""")
PDF_SYNTAX_DIAGNOSTIC = re.compile(rb"Syntax (?:Error|Warning)(?: \([0-9]+\))?: ")
IMAGE_FORMATS = {"image/png": "PNG", "image/jpeg": "JPEG"}
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
PNG_CHUNK = struct.Struct(">I4s")
PNG_HEADER = struct.Struct(">IIBBBBB")
PNG_DIMENSION_LIMIT = (1 << 31) - 1
PNG_DEPTHS = {
    0: (1, 2, 4, 8, 16),  # Grayscale.
    2: (8, 16),  # Truecolor.
    3: (1, 2, 4, 8),  # Indexed color.
    4: (8, 16),  # Grayscale with alpha.
    6: (8, 16),  # Truecolor with alpha.
}
JPEG_FILL = re.compile(rb"\xff*")
ZIP_LOCAL_HEADER = struct.Struct("<4s5H3I2H")
ZIP_DIRECTORY_HEADER_SIZE = 46
ZIP_END_RECORD = struct.Struct("<4s4H2IH")
ZIP_EXTRA_HEADER = struct.Struct("<HH")
ZIP_DESCRIPTOR = struct.Struct("<III")
ZIP_DESCRIPTOR_FLAG = 0x08


class Rejected(Exception):
    """Only fixed status codes cross the sandbox boundary."""


class DocumentXML(ET.TreeBuilder):
    def __init__(self):
        super().__init__()
        self.depth = 0
        self.nodes = 0

    def start(self, tag, attrs):
        self.depth += 1
        self.nodes += 1
        if self.depth > 64 or self.nodes > 150_000:
            raise Rejected("limit_exceeded")
        namespace, _, name = tag.removeprefix("{").partition("}")
        if namespace not in XML_NAMESPACES or name.lower() in ACTIVE_ELEMENTS:
            raise Rejected("unsafe")
        if any(key.rsplit("}", 1)[-1].lower() in
               {"base", "href", "src", "schemalocation", "nonamespaceschemalocation"}
               for key in attrs):
            raise Rejected("unsafe")
        return super().start(tag, attrs)

    def end(self, tag):
        self.depth -= 1
        return super().end(tag)

    def doctype(self, name, pubid, system):
        raise Rejected("unsafe")

    def pi(self, target, text):
        raise Rejected("unsafe")


def xml(data):
    # Expat and LibreOffice must interpret the same original bytes as UTF-8.
    # Reject NULs even though they decode as UTF-8: Expat can sniff BOM-less UTF-16.
    if b"\0" in data:
        raise Rejected("invalid")
    declaration = XML_DECLARATION.match(data, len(BOM_UTF8) if data.startswith(BOM_UTF8) else 0)
    if declaration is not None:
        encoding = XML_ENCODING.search(data, declaration.start(), declaration.end())
        if encoding is not None and encoding[2].lower() != b"utf-8":
            raise Rejected("invalid")
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        raise Rejected("invalid") from None
    parser = ET.XMLParser(target=DocumentXML())
    try:
        return ET.fromstring(data, parser=parser)
    except (ET.ParseError, LookupError, ValueError):
        raise Rejected("invalid") from None


def validate_zip_extra(extra):
    offset = 0
    while offset < len(extra):
        tag, length = ZIP_EXTRA_HEADER.unpack_from(extra, offset)
        offset += ZIP_EXTRA_HEADER.size + length
        if offset > len(extra):
            raise Rejected("invalid")
        if tag in (0x0001, 0x7075):  # ZIP64, alternate Unicode filename
            raise Rejected("unsafe")


def member_start(source, info, boundary):
    # Check the local record before using the central record to read the retained source.
    (signature, version, flags, method, time, date, crc, compressed, expanded,
     name_size, extra_size) = ZIP_LOCAL_HEADER.unpack_from(source, info.header_offset)
    name_start = info.header_offset + ZIP_LOCAL_HEADER.size
    extra_start = name_start + name_size
    start = extra_start + extra_size
    end = start + info.compress_size
    year, month, day, hour, minute, second = info.date_time
    expected_time = hour << 11 | minute << 5 | second // 2
    expected_date = (year - 1980) << 9 | month << 5 | day
    if (signature != b"PK\x03\x04" or version != (info.extract_version | info.reserved << 8) or
            flags != info.flag_bits or method != info.compress_type or
            time != expected_time or date != expected_date or end > boundary or
            source[name_start:extra_start] != info.filename.encode("ascii")):
        raise Rejected("invalid")
    validate_zip_extra(source[extra_start:start])
    declared = (info.CRC, info.compress_size, info.file_size)
    if flags & ZIP_DESCRIPTOR_FLAG:
        # Streaming ZIPs may use a signed or unsigned descriptor after the data.
        if (crc, compressed, expanded) != (0, 0, 0):
            raise Rejected("invalid")
        descriptor = source[end:boundary]
        if len(descriptor) == ZIP_DESCRIPTOR.size + 4 and descriptor[:4] == b"PK\x07\x08":
            descriptor = descriptor[4:]
        if len(descriptor) != ZIP_DESCRIPTOR.size or ZIP_DESCRIPTOR.unpack(descriptor) != declared:
            raise Rejected("invalid")
    elif end != boundary or (crc, compressed, expanded) != declared:
        raise Rejected("invalid")
    return start


def read_member(source, member):
    info, start = member
    compressed = source[start:start + info.compress_size]
    # ZipExtFile trusts the declared size and silently discards extra inflated bytes.
    if info.compress_type == zipfile.ZIP_DEFLATED:
        decoder = zlib.decompressobj(-zlib.MAX_WBITS)
        data = decoder.decompress(compressed, info.file_size + 1)
        if not decoder.eof or decoder.unused_data:
            raise Rejected("invalid")
    else:
        data = bytes(compressed)
    if len(data) != info.file_size or zlib.crc32(data) != info.CRC:
        raise Rejected("invalid")
    return data


def member_index(archive, source):
    entries = sorted(archive.infolist(), key=lambda info: info.header_offset)
    if len(entries) > 1024:
        raise Rejected("limit_exceeded")
    if (sum(info.file_size for info in entries) > 24 * 1024 * 1024 or
            any(info.file_size > FILE_LIMIT for info in entries)):
        raise Rejected("limit_exceeded")
    end_offset = len(source) - len(archive.comment) - ZIP_END_RECORD.size
    (signature, disk, directory_disk, disk_count, count, directory_size,
     directory_start, comment_size) = ZIP_END_RECORD.unpack_from(source, end_offset)
    if (signature != b"PK\x05\x06" or disk or directory_disk or
            disk_count != count or count != len(entries) or comment_size != len(archive.comment) or
            directory_start + directory_size != end_offset or archive.start_dir != directory_start or
            not entries or entries[0].header_offset != 0):
        raise Rejected("invalid")
    seen = set()
    members = {}
    parsed_directory_size = 0
    for index, info in enumerate(entries):
        name = info.filename.removesuffix("/")
        kind = stat.S_IFMT(info.external_attr >> 16)
        accepted_kind = stat.S_IFDIR if info.is_dir() else stat.S_IFREG
        allowed_flags = 0x0800 | ZIP_DESCRIPTOR_FLAG  # UTF-8 name, streaming descriptor
        if info.compress_type == zipfile.ZIP_DEFLATED:
            allowed_flags |= 0x0006  # Deflate compression level hints
        if (
            info.orig_filename != info.filename or
            (name not in ("[Content_Types].xml", "_rels/.rels") and
             not PART_NAME.fullmatch(name)) or
            name.lower() in seen or kind not in (0, accepted_kind) or
            info.flag_bits & ~allowed_flags or info.volume or
            info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
        ):
            raise Rejected("unsafe")
        validate_zip_extra(info.extra)
        parsed_directory_size += (
            ZIP_DIRECTORY_HEADER_SIZE + len(info.filename) + len(info.extra) + len(info.comment)
        )
        boundary = entries[index + 1].header_offset if index + 1 < len(entries) else directory_start
        member = (info, member_start(source, info, boundary))
        seen.add(name.lower())
        if info.is_dir():
            if info.file_size or read_member(source, member):
                raise Rejected("invalid")
        else:
            members[name] = member
    if parsed_directory_size != directory_size:
        raise Rejected("invalid")
    return members


def part_types(manifest, members):
    if manifest.tag != CONTENT_TYPES + "Types":
        raise Rejected("invalid")
    defaults = {}
    overrides = {}
    for part in manifest:
        mime = part.get("ContentType")
        if not mime or len(part):
            raise Rejected("invalid")
        if part.tag == CONTENT_TYPES + "Default":
            key = part.get("Extension", "").lower()
            table = defaults
            if not re.fullmatch(r"[a-z0-9]+", key):
                raise Rejected("invalid")
        elif part.tag == CONTENT_TYPES + "Override":
            key = part.get("PartName", "")
            table = overrides
            if not key.startswith("/") or key[1:] not in members:
                raise Rejected("invalid")
            key = key[1:]
        else:
            raise Rejected("invalid")
        if key in table:
            raise Rejected("invalid")
        table[key] = mime
    return {
        name: overrides.get(name, defaults.get(name.rsplit(".", 1)[-1].lower()))
        for name in members if name != "[Content_Types].xml"
    }


def validate_relationships(root, path, types, main):
    if root.tag != RELATIONSHIPS + "Relationships":
        raise Rejected("invalid")
    if path == "_rels/.rels":
        base = ""
    else:
        base, sep, owner = path.rpartition("/_rels/")
        if not sep or "/" in owner or not owner.endswith(".rels"):
            raise Rejected("invalid")
        if base + "/" + owner.removesuffix(".rels") not in types:
            raise Rejected("invalid")

    ids = set()
    main_count = 0
    for entry in root:
        if entry.tag != RELATIONSHIPS + "Relationship" or len(entry):
            raise Rejected("invalid")
        role, target, rel_id = (entry.get(key, "") for key in ("Type", "Target", "Id"))
        if (role not in REL_TYPES or entry.get("TargetMode", "Internal") != "Internal" or
                set(entry.attrib) - {"Id", "Type", "Target", "TargetMode"}):
            raise Rejected("unsafe")
        # URI escapes, query strings, fragments and backslashes have no place in local part paths.
        if not re.fullmatch(r"/?[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*", target):
            raise Rejected("unsafe")
        resolved = posixpath.normpath(
            target[1:] if target.startswith("/") else posixpath.join(base, target)
        )
        mime = types.get(resolved)
        if not rel_id or rel_id in ids or not mime or mime == REL_MIME:
            raise Rejected("invalid")
        ids.add(rel_id)
        if role == OFFICE_REL + "officeDocument":
            if path != "_rels/.rels" or resolved != main:
                raise Rejected("invalid")
            main_count += 1
        if (role == OFFICE_REL + "image") != (mime in IMAGE_FORMATS):
            raise Rejected("invalid")
    if path == "_rels/.rels" and main_count != 1:
        raise Rejected("invalid")


def inspect_office(source, write_package):
    view = memoryview(source)
    try:
        archive = zipfile.ZipFile(io.BytesIO(source), "r")
    except NotImplementedError:
        # Opening the source ZIP checks the central directory's extraction version.
        raise Rejected("invalid") from None
    with archive:
        members = member_index(archive, view)
        if "[Content_Types].xml" not in members:
            raise Rejected("unsupported")
        manifest = read_member(view, members["[Content_Types].xml"])
        types = part_types(xml(manifest), members)
        candidates = [name for name, data in FORMATS.items() if data[0] in members]
        if not candidates:
            raise Rejected("unsupported")
        if len(candidates) != 1:
            raise Rejected("invalid")
        kind = candidates[0]
        main, mime, family, root_name, *_ = FORMATS[kind]
        if types.get(main) != MIME + mime + ".main+xml":
            raise Rejected("unsafe")
        if types.get("_rels/.rels") != REL_MIME:
            raise Rejected("invalid")
        main_tag = f"{{{OOXML}{family}/2006/main}}{root_name}"

        # Give LibreOffice a fresh archive of the validated parts, with no source ZIP metadata.
        if write_package:
            with zipfile.ZipFile(f"/tmp/source.{kind}", "w") as clean:
                clean.writestr("[Content_Types].xml", manifest)
                validate_parts(view, members, types, main, main_tag, clean)
        else:
            validate_parts(view, members, types, main, main_tag, None)
        return kind


def validate_png(data):
    if not data.startswith(PNG_SIGNATURE):
        raise Rejected("invalid")
    view = memoryview(data)
    offset = len(PNG_SIGNATURE)
    seen_palette = False
    seen_data = False
    data_ended = False
    while offset < len(data):
        size, kind = PNG_CHUNK.unpack_from(view, offset)
        payload_end = offset + PNG_CHUNK.size + size
        crc, = struct.unpack_from(">I", view, payload_end)
        if zlib.crc32(view[offset + 4:payload_end]) != crc:
            raise Rejected("invalid")
        if not re.fullmatch(rb"[A-Za-z]{2}[A-Z][A-Za-z]", kind):
            raise Rejected("invalid")
        if kind == b"IHDR":
            if offset != len(PNG_SIGNATURE) or size != PNG_HEADER.size:
                raise Rejected("invalid")
            width, height, depth, color_type, compression, filter_method, interlace = (
                PNG_HEADER.unpack_from(view, offset + PNG_CHUNK.size)
            )
            if not 0 < width <= PNG_DIMENSION_LIMIT or not 0 < height <= PNG_DIMENSION_LIMIT:
                raise Rejected("invalid")
            if depth not in PNG_DEPTHS.get(color_type, ()):
                raise Rejected("invalid")
            if compression != 0 or filter_method != 0 or interlace not in (0, 1):
                raise Rejected("invalid")
            if width * height > IMAGE_PIXEL_LIMIT:
                raise Rejected("limit_exceeded")
            palette_limit = 1 << depth if color_type == 3 else 256
        elif offset == len(PNG_SIGNATURE):
            raise Rejected("invalid")
        offset = payload_end + 4
        if kind == b"IEND":
            if size or not seen_data or offset != len(data):
                raise Rejected("invalid")
            return
        if kind in (b"acTL", b"fcTL", b"fdAT") or (kind[:1].isupper() and
                kind not in (b"IHDR", b"PLTE", b"IDAT")):
            raise Rejected("unsafe")
        if kind == b"PLTE":
            if (color_type in (0, 4) or seen_palette or seen_data or
                    not 0 < size <= palette_limit * 3 or size % 3):
                raise Rejected("invalid")
            seen_palette = True
        if kind == b"IDAT":
            if data_ended or (color_type == 3 and not seen_palette):
                raise Rejected("invalid")
            seen_data = True
        elif seen_data:
            data_ended = True
    raise Rejected("invalid")


def validate_jpeg(data):
    if not data.startswith(b"\xff\xd8"):
        raise Rejected("invalid")
    offset = 2
    scanning = False
    seen_scan = False
    while offset < len(data):
        marker_start = data.find(b"\xff", offset) if scanning else offset
        if marker_start < 0 or data[marker_start] != 0xff:
            raise Rejected("invalid")
        code_at = JPEG_FILL.match(data, marker_start).end()
        if code_at == len(data):
            raise Rejected("invalid")
        code = data[code_at]
        offset = code_at + 1
        if scanning and (code == 0 or 0xd0 <= code <= 0xd7):
            continue  # Byte stuffing or a restart marker inside the scan.
        if code == 0xd9:
            if not seen_scan or offset != len(data):
                raise Rejected("invalid")
            return
        if code < 0xc0 or 0xd0 <= code <= 0xd8:
            raise Rejected("invalid")
        size, = struct.unpack_from(">H", data, offset)
        if size < 2 or offset + size > len(data):
            raise Rejected("invalid")
        offset += size
        scanning = code == 0xda
        seen_scan |= scanning
    raise Rejected("invalid")


def validate_image(data, mime):
    from PIL import Image

    expected = IMAGE_FORMATS[mime]
    if expected == "PNG":
        validate_png(data)
    else:
        validate_jpeg(data)
    try:
        with Image.open(io.BytesIO(data), formats=[expected]) as image:
            if image.format != expected or getattr(image, "n_frames", 1) != 1:
                raise Rejected("unsafe")
            if image.width * image.height > IMAGE_PIXEL_LIMIT:
                raise Rejected("limit_exceeded")
            image.load()  # Opening parses headers. This also decodes the pixel data.
    except Image.DecompressionBombError:
        raise Rejected("limit_exceeded") from None
    except (EOFError, OSError, SyntaxError, ValueError):
        raise Rejected("invalid") from None


def validate_parts(source, members, types, main, main_tag, clean):
    for name, member in members.items():
        if name == "[Content_Types].xml":
            continue  # The manifest was already read and parsed.
        mime = types.get(name)
        relationship_path = "_rels" in name.lower().split("/")
        if relationship_path != (mime == REL_MIME):
            raise Rejected("invalid")
        data = read_member(source, member)
        if relationship_path:
            validate_relationships(xml(data), name, types, main)
        elif mime in IMAGE_FORMATS:
            validate_image(data, mime)
        elif mime in OFFICE_TYPES or mime == CORE_MIME or name == main:
            root = xml(data)
            if name == main and root.tag != main_tag:
                raise Rejected("invalid")
        else:
            raise Rejected("unsafe")
        if clean is not None:
            clean.writestr(name, data)


PDF_ACTIVE_KEYS = {
    "/A", "/AA", "/AF", "/EF", "/RF", "/OpenAction", "/XFA", "/JS", "/JavaScript",
    "/EmbeddedFiles", "/RichMediaContent", "/RichMediaSettings", "/Collection", "/URI",
    "/PresSteps", "/OPI",
}
PDF_ACTIVE_NAMES = {
    "/Action", "/EmbeddedFile", "/Filespec", "/FileAttachment", "/RichMedia", "/Screen",
    "/Movie", "/Sound", "/3D", "/Rendition", "/PS",
}


PDF_ACTIONS = {
    "/GoTo", "/GoToR", "/GoToE", "/Launch", "/Thread", "/URI", "/Sound", "/Movie",
    "/Hide", "/Named", "/SubmitForm", "/ResetForm", "/ImportData", "/JavaScript",
    "/SetOCGState", "/Rendition", "/Trans", "/GoTo3DView", "/RichMediaExecute",
}


def validate_pdf_objects(trailer, objects):
    seen = set()
    nodes = 0

    def visit(obj, depth=0):
        nonlocal nodes
        nodes += 1
        if depth > 64 or nodes > 250_000:
            raise Rejected("limit_exceeded")
        if not isinstance(obj, (pikepdf.Array, pikepdf.Dictionary, pikepdf.Stream)):
            return
        if obj.is_indirect:
            if obj.objgen in seen:
                return
            seen.add(obj.objgen)
        if isinstance(obj, pikepdf.Array):
            for value in obj:
                visit(value, depth + 1)
            return

        stream = isinstance(obj, pikepdf.Stream)
        keys = set(obj.keys())
        if (keys & PDF_ACTIVE_KEYS or
                stream and keys & {"/F", "/FFilter", "/FDecodeParms", "/Ref"}):
            raise Rejected("unsafe")
        for key in ("/Type", "/Subtype"):
            name = obj.get(key)
            if isinstance(name, pikepdf.Name) and str(name) in PDF_ACTIVE_NAMES:
                raise Rejected("unsafe")
        action = obj.get("/S")
        if isinstance(action, pikepdf.Name) and str(action) in PDF_ACTIONS:
            raise Rejected("unsafe")
        for _, value in obj.items():
            visit(value, depth + 1)

    visit(trailer)
    for obj in objects:
        visit(obj)


def inspect_pdf(source):
    if not re.match(rb"%PDF-[12]\.[0-9](?:\r\n?|\n)", source):
        raise Rejected("invalid")
    if not source.rstrip(b"\0\t\n\f\r ").endswith(b"%%EOF"):
        raise Rejected("invalid")
    with pikepdf.open(io.BytesIO(source), attempt_recovery=False,
                      inherit_page_attributes=False) as pdf:
        if pdf.is_encrypted:
            raise Rejected("unsafe")
        objects = pdf.objects
        if len(objects) > 25_000:
            raise Rejected("limit_exceeded")
        count = len(pdf.pages)
        if count > PAGE_LIMIT:
            raise Rejected("limit_exceeded")
        if count == 0:
            raise Rejected("invalid")
        validate_pdf_objects(pdf.trailer, objects)
        if pdf.get_warnings():
            raise Rejected("invalid")
        return count


def convert_office(kind):
    *_, import_filter, module = FORMATS[kind]
    profile = Path("/tmp/profile/user")
    profile.mkdir(parents=True)
    (profile / "registrymodifications.xcu").write_text(
        '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
        '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
        '<prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>'
        '<prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop>'
        '</item></oor:items>',
        encoding="utf-8",
    )
    export = f'pdf:{module}_pdf_Export:{{"ExportFormFields":{{"type":"boolean","value":"false"}}}}'
    subprocess.run([
        "/opt/libreoffice/program/soffice", "--headless", "--norestore",
        "-env:UserInstallation=file:///tmp/profile", "--infilter=" + import_filter,
        "--convert-to", export, "--outdir", "/tmp", f"/tmp/source.{kind}",
    ], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, check=True)
    path = Path("/tmp/source.pdf")
    if not path.is_file():
        raise Rejected("invalid")
    with path.open("rb") as handle:
        pdf = handle.read(FILE_LIMIT + 1)
    if len(pdf) > FILE_LIMIT:
        raise Rejected("limit_exceeded")
    return pdf


def extract_pages(count):
    with tempfile.TemporaryFile(dir="/tmp") as diagnostics:
        result = subprocess.run([
            "/usr/bin/pdftotext", "-enc", "UTF-8", "-eol", "unix", "-f", "1",
            "-l", str(count), "/tmp/source.pdf", "/tmp/pages.txt",
        ], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=diagnostics)
        # Exit 1 can also mean a source I/O failure, and exit 2 means output-open failure.
        # Reject identified parser diagnostics, including those emitted with exit 0.
        if result.returncode in (0, 1) and diagnostics.tell():
            diagnostics.seek(0)
            if all(PDF_SYNTAX_DIAGNOSTIC.match(line) for line in diagnostics):
                raise Rejected("invalid")
            raise RuntimeError("PDF text extraction failed")
        result.check_returncode()
    # An assigned Unicode scalar occupies at most three UTF-8 bytes per UTF-16 unit.
    with open("/tmp/pages.txt", "rb") as output:
        maximum = 3 * DOCUMENT_TEXT_LIMIT + count
        data = output.read(maximum + 1)
    if len(data) > maximum:
        raise Rejected("limit_exceeded")
    parts = data.decode("utf-8").split("\f")
    if len(parts) != count + 1 or parts.pop() != "":
        raise Rejected("invalid")
    total = 0
    for text in parts:
        length = len(text.encode("utf-16-le")) // 2
        total += length
        if length > PAGE_TEXT_LIMIT or total > DOCUMENT_TEXT_LIMIT:
            raise Rejected("limit_exceeded")
    return [{"page": n, "text": text} for n, text in enumerate(parts, 1)]


def process(mode, source):
    if not source:
        raise Rejected("invalid")
    if len(source) > FILE_LIMIT:
        raise Rejected("limit_exceeded")
    canonical = b""
    if source.startswith(b"%PDF-"):
        kind = "pdf"
        count = inspect_pdf(source)
    elif source.startswith(b"PK\x03\x04"):
        kind = inspect_office(source, write_package=mode == "convert")
        if mode == "convert":
            canonical = convert_office(kind)
            count = inspect_pdf(canonical)
    else:
        raise Rejected("unsupported")
    if mode == "inspect":
        return {"status": "supported", "format": kind}, canonical
    if kind == "pdf":
        Path("/tmp/source.pdf").write_bytes(source)
    return {"status": "converted", "format": kind, "pages": extract_pages(count)}, canonical


def main():
    mode = sys.argv[1]
    if mode not in ("inspect", "convert"):
        raise SystemExit(1)
    try:
        source = sys.stdin.buffer.read(FILE_LIMIT + 1)
        result, pdf = process(mode, source)
    except Rejected as denial:
        result, pdf = {"status": str(denial)}, b""
    except pikepdf.PasswordError:
        result, pdf = {"status": "unsafe"}, b""
    except (pikepdf.PdfError, zipfile.BadZipFile, UnicodeError, struct.error, zlib.error):
        result, pdf = {"status": "invalid"}, b""
    header = json.dumps(result, separators=(",", ":")).encode("ascii")
    sys.stdout.buffer.write(struct.pack(">I", len(header)))
    sys.stdout.buffer.write(header)
    sys.stdout.buffer.write(pdf)


if __name__ == "__main__":
    main()
