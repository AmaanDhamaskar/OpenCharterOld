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
from pathlib import Path

import pikepdf


FILE_LIMIT = 8 * 1024 * 1024
PAGE_LIMIT = 256
PAGE_TEXT_LIMIT = 65_536
DOCUMENT_TEXT_LIMIT = 1_048_576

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
IMAGE_MAGIC = {"image/png": b"\x89PNG\r\n\x1a\n", "image/jpeg": b"\xff\xd8\xff"}
ZIP_LOCAL_HEADER = struct.Struct("<26xHH")  # Finish with filename and extra data lengths.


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
    return ET.fromstring(data, parser=ET.XMLParser(target=DocumentXML()))


def read_member(archive, source, info):
    # Opening validates the local header, filename and entry overlap. ZipExtFile's
    # reads trust the declared size and silently discard extra inflated bytes.
    with archive.open(info):
        name_size, extra_size = ZIP_LOCAL_HEADER.unpack_from(source, info.header_offset)
        start = info.header_offset + ZIP_LOCAL_HEADER.size + name_size + extra_size
        compressed = source[start:start + info.compress_size]
        if len(compressed) != info.compress_size:
            raise Rejected("invalid")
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
    entries = archive.infolist()
    if len(entries) > 1024:
        raise Rejected("limit_exceeded")
    if (sum(info.file_size for info in entries) > 24 * 1024 * 1024 or
            any(info.file_size > FILE_LIMIT for info in entries)):
        raise Rejected("limit_exceeded")
    seen = set()
    members = {}
    for info in entries:
        name = info.filename.removesuffix("/")
        kind = stat.S_IFMT(info.external_attr >> 16)
        accepted_kind = stat.S_IFDIR if info.is_dir() else stat.S_IFREG
        if (
            info.orig_filename != info.filename or
            (name not in ("[Content_Types].xml", "_rels/.rels") and
             not PART_NAME.fullmatch(name)) or
            name.lower() in seen or kind not in (0, accepted_kind) or
            info.flag_bits & 0x41 or
            info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
        ):
            raise Rejected("unsafe")
        seen.add(name.lower())
        if info.is_dir():
            if info.file_size or read_member(archive, source, info):
                raise Rejected("invalid")
        else:
            members[name] = info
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
        if (role == OFFICE_REL + "image") != (mime in IMAGE_MAGIC):
            raise Rejected("invalid")
    if path == "_rels/.rels" and main_count != 1:
        raise Rejected("invalid")


def inspect_office(source, write_package):
    view = memoryview(source)
    with zipfile.ZipFile(io.BytesIO(source)) as archive:
        members = member_index(archive, view)
        if "[Content_Types].xml" not in members:
            raise Rejected("unsupported")
        manifest = read_member(archive, view, members["[Content_Types].xml"])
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
                validate_parts(archive, view, members, types, main, main_tag, clean)
        else:
            validate_parts(archive, view, members, types, main, main_tag, None)
        return kind


def validate_parts(archive, source, members, types, main, main_tag, clean):
    for name, info in members.items():
        if name == "[Content_Types].xml":
            continue  # The manifest was already read and parsed.
        data = read_member(archive, source, info)
        mime = types.get(name)
        if mime in IMAGE_MAGIC:
            if not data.startswith(IMAGE_MAGIC[mime]):
                raise Rejected("invalid")
        elif mime == REL_MIME:
            validate_relationships(xml(data), name, types, main)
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
        if result.returncode > 0 or (result.returncode == 0 and diagnostics.tell()):
            raise Rejected("invalid")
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
    except (pikepdf.PdfError, ET.ParseError, zipfile.BadZipFile, UnicodeError, struct.error,
            zlib.error):
        result, pdf = {"status": "invalid"}, b""
    header = json.dumps(result, separators=(",", ":")).encode("ascii")
    sys.stdout.buffer.write(struct.pack(">I", len(header)))
    sys.stdout.buffer.write(header)
    sys.stdout.buffer.write(pdf)


if __name__ == "__main__":
    main()
