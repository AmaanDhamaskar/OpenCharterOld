# SPDX-License-Identifier: AGPL-3.0-or-later
"""Check the imported Poppler image against the measured native build inputs."""

import hashlib
from io import BytesIO
import os
import re
import stat
import tarfile

from pdf_inspector_qualification import MIB, QualificationFailure
from pdf_poppler_native_facts import archive_file


# Complete manifests measured on the packaged and rebuilt native controls.
# https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52664594989
PINS = {
    "x86_64": (
        b"amd64", "ld-linux-x86-64.so.2",
        "6cc3d2b7536304d4e5803fc1d0147953080617aaf8032a9a2ab7fcbfa3a20e65",
        "e640e301c6434061af1ae746059c208cd9f7c61f3fef762e658c481c0565d15f",
    ),
    "aarch64": (
        b"arm64", "ld-linux-aarch64.so.1",
        "9221f7247772d17e2fbcdfeb875f34d77eea214067fc4c13447acfe50da23264",
        "f444da3556b6b5d0219b4f9489216bb7d26f5cccfc4d11bb711b26bc0d0ba5c8",
    ),
}
INVALID_RUNTIME = "Poppler staged runtime bytes disagreed with the native manifest."
INVALID_MANIFEST = "Poppler native runtime manifest disagreed."


def read_regular(path, limit, failure):
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise QualificationFailure(failure)
        contents = stream.read(limit + 1)
    if not 0 < len(contents) <= limit:
        raise QualificationFailure(failure)
    return contents


def runtime_manifest(records, architecture, from_source):
    target, loader, packaged, rebuilt = PINS[architecture]
    contents = records["runtime-digests"]
    if hashlib.sha256(contents).hexdigest() != (rebuilt if from_source else packaged):
        raise QualificationFailure(INVALID_MANIFEST)
    header, _, listing = contents.partition(b"\n")
    files = {}
    for entry in listing.splitlines():
        match = re.fullmatch(rb"([0-9a-f]{64}) ([A-Za-z0-9_.+-]{1,117})", entry)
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
        or list(files) != sorted(files) or loader not in files or "libpoppler.so.147" not in files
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


def stage_elf(archive, path, digest, mode):
    contents = read_regular(path, 128 * MIB, INVALID_RUNTIME)
    if hashlib.sha256(contents).hexdigest() != digest:
        raise QualificationFailure(INVALID_RUNTIME)
    archive_file(archive, f"runtime/{path.name}", contents, mode)


def stage_runtime(archive, runtime, loader, files):
    if not stat.S_ISDIR(runtime.lstat().st_mode) or {path.name for path in runtime.iterdir()} != files.keys():
        raise QualificationFailure(INVALID_MANIFEST)
    directory = tarfile.TarInfo("runtime")
    directory.type = tarfile.DIRTYPE
    directory.mode = 0o755
    archive.addfile(directory)
    for name, digest in files.items():
        stage_elf(archive, runtime / name, digest, 0o555 if name == loader else 0o444)


def check_runtime_mismatch(work, runtime, loader, files):
    changed = work / loader
    contents = bytearray(read_regular(runtime / loader, 128 * MIB, INVALID_RUNTIME))
    contents[-1] ^= 1
    changed.write_bytes(contents)
    with tarfile.open(fileobj=BytesIO(), mode="w") as image:
        try:
            stage_elf(image, changed, files[loader], 0o555)
        except QualificationFailure as error:
            if str(error) != INVALID_RUNTIME:
                raise
        else:
            raise QualificationFailure("Poppler accepted a changed runtime at the original path.")
    print("Poppler denied a changed runtime at the original path.")
