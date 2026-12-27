"""Private child process for the fixed synthetic PDF inspector probes."""

import ctypes
from importlib import metadata
import io
from pathlib import Path
import re
import socket
import sys
import sysconfig
import tempfile


sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_pins import VERSIONS  # noqa: E402


IDENTITY_FAILURE = 2
MALFORMED = 3
WARNINGS = 4
MISSING_DEPENDENCY = 5
UNEXPECTED = 6
HOST_FRIBIDI = 7
MAX_INPUT = 4096


def socket_creation_blocked():
    for create in (socket.socket, socket.socketpair):
        try:
            endpoints = create()
        except PermissionError:
            continue
        for endpoint in endpoints if isinstance(endpoints, tuple) else (endpoints,):
            endpoint.close()
        return False
    return True


def mapped_libraries(stem):
    with Path("/proc/self/maps").open(encoding="utf-8") as maps:
        return {
            Path(line.split(maxsplit=5)[-1].rstrip("\n"))
            for line in maps if f"/{stem}.so" in line
        }


def pillow_inventory():
    if sys.prefix == sys.base_prefix or not socket_creation_blocked():
        return UNEXPECTED
    if mapped_libraries("libfribidi"):
        return IDENTITY_FAILURE
    from PIL import _imaging, _imagingft

    site = Path(sysconfig.get_path("platlib"))
    if any(
        not Path(module.__file__).resolve().is_relative_to(site)
        for module in (_imaging, _imagingft)
    ):
        return IDENTITY_FAILURE
    if (
        _imaging.zlib_ng_version != "2.3.3"
        or re.fullmatch(r"1\.\d+(?:\.\d+){0,2}", _imaging.zlib_version) is None
    ):
        return IDENTITY_FAILURE
    raqm_version = ctypes.CDLL(_imagingft.__file__).raqm_version_string
    raqm_version.argtypes = ()
    raqm_version.restype = ctypes.c_char_p
    if raqm_version() != b"0.11.0":
        return IDENTITY_FAILURE
    zlib = mapped_libraries("libz")
    if len(zlib) != 1 or any(path.is_relative_to(site) for path in zlib):
        return IDENTITY_FAILURE
    fribidi = mapped_libraries("libfribidi")
    if any(path.is_relative_to(site) for path in fribidi):
        return IDENTITY_FAILURE
    if _imagingft.HAVE_FRIBIDI:
        if len(fribidi) != 1 or _imagingft.raqm_version != "0.11.0":
            return IDENTITY_FAILURE
        return HOST_FRIBIDI
    return IDENTITY_FAILURE if fribidi or _imagingft.HAVE_RAQM else 0


def fixture(kind):
    objects = (
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 12 12] "
        b"/Resources << >> /Contents 4 0 R >>",
        b"<< /Length 4 >>\nstream\nq\nQ\nendstream",
    )
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(f"{number} 0 obj\n".encode("ascii"))
        pdf.extend(body + b"\nendobj\n")
    xref = len(pdf)
    if kind == "malformed":
        xref = 1
    pdf.extend(b"xref\n0 5\n0000000000 65535 f \n")
    for offset in offsets:
        pdf.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    size = 6 if kind == "warning" else 5
    pdf.extend(f"trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode("ascii"))
    return bytes(pdf)


def inspect(pikepdf, document):
    if len(document) > MAX_INPUT:
        return MALFORMED
    try:
        with pikepdf.open(io.BytesIO(document), attempt_recovery=False, suppress_warnings=True) as pdf:
            problems = pdf.check_pdf_syntax()
            if problems:
                return WARNINGS if all(problem.startswith("WARNING:") for problem in problems) else MALFORMED
            if len(pdf.pages) != 1:
                return MALFORMED
    except (pikepdf.PdfError, ValueError):
        return MALFORMED
    except Warning:
        return WARNINGS
    return 0


def qpdf_check(pikepdf, document):
    # QPDFJob exposes the qpdf command-line checker from the pinned library.
    with tempfile.NamedTemporaryFile(suffix=".pdf") as fixture_file:
        fixture_file.write(document)
        fixture_file.flush()
        try:
            job = pikepdf.Job([
                "qpdf", "--suppress-recovery", "--check", fixture_file.name,
            ])
            job.run()
        except pikepdf.PdfError:
            return MALFORMED
        if job.exit_code == 0 and not job.has_warnings:
            return 0
        if job.exit_code == 3 and job.has_warnings:
            return WARNINGS
        return MALFORMED if job.exit_code == 2 else UNEXPECTED


def main(library, expected_qpdf, kind):
    if sys.prefix == sys.base_prefix or not socket_creation_blocked():
        return UNEXPECTED
    site = Path(sysconfig.get_path("platlib"))
    try:
        installed = {item.metadata["Name"].lower(): item.version for item in metadata.distributions()}
    except (TypeError, KeyError):
        return IDENTITY_FAILURE
    if installed != VERSIONS:
        return IDENTITY_FAILURE
    try:
        import packaging
        import pikepdf
        from lxml import etree
        from PIL import _imaging
    except ImportError:
        return MISSING_DEPENDENCY
    for module in (packaging, pikepdf, etree, _imaging):
        if not Path(module.__file__).resolve().is_relative_to(site):
            return IDENTITY_FAILURE
    if (
        pikepdf.__version__ != VERSIONS["pikepdf"] or pikepdf.__libqpdf_version__ != expected_qpdf
        or etree.LIBXML_VERSION != (2, 14, 6) or etree.LIBXSLT_VERSION != (1, 1, 43)
    ):
        return IDENTITY_FAILURE
    expected_path = str(site / library)
    with Path("/proc/self/maps").open(encoding="utf-8") as maps:
        loaded = {
            line.split(maxsplit=5)[-1].rstrip("\n")
            for line in maps if "/libqpdf" in line
        }
    if loaded != {expected_path}:
        return IDENTITY_FAILURE
    document = fixture(kind)
    python_result = inspect(pikepdf, document)
    qpdf_result = qpdf_check(pikepdf, document)
    return python_result if python_result == qpdf_result else UNEXPECTED


if __name__ == "__main__":
    if sys.argv[1:] == ["--pillow-inventory"]:
        sys.exit(pillow_inventory())
    sys.exit(main(*sys.argv[1:]))
