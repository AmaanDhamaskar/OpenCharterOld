# SPDX-License-Identifier: AGPL-3.0-or-later
"""Check the imported Poppler image against the measured native build inputs."""

import hashlib
from io import BytesIO
import re
import shutil
import stat
import tarfile

from pdf_inspector_qualification import MIB, QualificationFailure
from pdf_poppler_native_facts import archive_file


# Previously verified packaged and rebuilt builds from the pinned Debian inputs.
# https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52658458842
PINS = {
    "x86_64": (
        b"amd64", "ld-linux-x86-64.so.2",
        "b2df024c2ba0a5885e975534a53531a4af5294a1427deb5518ceea2280e8fdd5",
        "8f199d8f320d485c8a0051676b8a0d6c6019900e5643b685afd7e304250ef340",
        "9b7c4f382815c79155fff168b060e7b37608b2b1f77cb44d8bb87ab5c8222cb2",
    ),
    "aarch64": (
        b"arm64", "ld-linux-aarch64.so.1",
        "e2fa552fc16cd677a7a2642944da3c00f8e53613d49d39ae6274c2e551d0fade",
        "1f0501fa504e2afc71bf2416459eb9a436a86e0be1431147fffb61d7262a2b8b",
        "aba46bd6724c62033109ed51d0cbe66fdddc2c57ab57db4d388b92c36baaf07c",
    ),
}
INVALID_RUNTIME = "Poppler staged runtime bytes disagreed with the native manifest."
INVALID_MANIFEST = "Poppler native runtime manifest disagreed."


def read_regular(path, limit, failure):
    if not stat.S_ISREG(path.lstat().st_mode):
        raise QualificationFailure(failure)
    with path.open("rb") as stream:
        contents = stream.read(limit + 1)
    if not 0 < len(contents) <= limit:
        raise QualificationFailure(failure)
    return contents


def runtime_manifest(records, architecture, from_source):
    target, loader, loader_digest, packaged, rebuilt = PINS[architecture]
    contents = records["runtime-digests"]
    header, _, listing = contents.partition(b"\n")
    files = {}
    for entry in listing.splitlines():
        match = re.fullmatch(rb"([0-9a-f]{64}) ([A-Za-z0-9_.+-]{1,118})", entry)
        if not match:
            raise QualificationFailure(INVALID_MANIFEST)
        digest, name = (part.decode("ascii") for part in match.groups())
        if name in files or name in (".", ".."):
            raise QualificationFailure(INVALID_MANIFEST)
        files[name] = digest

    expected_closure = [f"/runtime/{name}".encode("ascii") for name in files]
    closure = records["closure"].splitlines(keepends=True)
    if (
        header != target or not contents.endswith(b"\n") or not 0 < len(files) < 96
        or list(files) != sorted(files) or files.get(loader) != loader_digest
        or files.get("libpoppler.so.147") != (rebuilt if from_source else packaged)
        or sorted(closure) != [name + b"\n" for name in expected_closure]
    ):
        raise QualificationFailure(INVALID_MANIFEST)
    return loader, files


def profile_digest(records, architecture):
    digest = hashlib.sha256(b"opencharter-poppler-facts-v1\0dpi=144;crop;top-down\0")
    digest.update(architecture.encode("ascii") + b"\0")
    for name, contents in records.items():
        digest.update(name.encode("ascii") + b"\0" + hashlib.sha256(contents).digest())
    return digest.digest()


def stage_runtime(archive, runtime, loader, files):
    if not stat.S_ISDIR(runtime.lstat().st_mode) or {path.name for path in runtime.iterdir()} != files.keys():
        raise QualificationFailure(INVALID_MANIFEST)
    directory = tarfile.TarInfo("runtime")
    directory.type = tarfile.DIRTYPE
    directory.mode = 0o755
    archive.addfile(directory)
    for name, digest in files.items():
        contents = read_regular(runtime / name, 128 * MIB, INVALID_RUNTIME)
        if hashlib.sha256(contents).hexdigest() != digest:
            raise QualificationFailure(INVALID_RUNTIME)
        archive_file(archive, f"runtime/{name}", contents, 0o555 if name == loader else 0o444)


def check_runtime_mismatch(work, runtime, loader, files):
    changed_runtime = work / "runtime-mismatch"
    shutil.copytree(runtime, changed_runtime)
    path = changed_runtime / loader
    contents = bytearray(read_regular(path, 128 * MIB, INVALID_RUNTIME))
    contents[-1] ^= 1
    path.unlink()
    path.write_bytes(contents)
    with tarfile.open(fileobj=BytesIO(), mode="w") as image:
        try:
            stage_runtime(image, changed_runtime, loader, files)
        except QualificationFailure as error:
            if str(error) != INVALID_RUNTIME:
                raise
        else:
            raise QualificationFailure("Poppler accepted a changed runtime at the original path.")
    print("Poppler denied a changed runtime at the original path.")
