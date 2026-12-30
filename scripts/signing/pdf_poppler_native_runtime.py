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
# Measured independently before staging was allowed for the allocation profile.
# https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52677870340
ALLOCATION_MANIFEST_PINS = {
    "x86_64": "2ce4968b65aacaf0662b42d3a641a7a1a6f6a9f183faaeb66a23dda7c5c96d78",
    "aarch64": "631ac7ecdc9777b38393421c27fbb27eccad294534cf9d7172fce59f57e4149d",
}
# Remeasured with the bitmap-clear and isolated metadata instrumentation.
# https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52684270958
ALLOCATION_PROFILE_PINS = {
    "x86_64": "03e4839139967e34b11dbb45d7ff77f66d27a349fee4df6cc0686da8accc572a",
    "aarch64": "0e76af5c0a0f663c269c4fb868ed11fd791341d9277075e10d010f7a1bb904ce",
}

# Complete profiles measured before the independent pins were installed.
# https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52670899696
PROFILE_PINS = {
    "x86_64": {
        "packaged": "953386b0f39410716bb805eeaec0399bd8b9129675222dc2b8d0b11f3f4b432d",
        "rebuilt": "cd5d40c2883e01080f960fd97e557c3e50eeb8843ac6d6ec10eb4649318c2007",
    },
    "aarch64": {
        "packaged": "e634d1524c4976fc63044d5518ee2c07445c038c73c443b364448a1a0bae39e9",
        "rebuilt": "08d8ccd10cb1cce2ba09ba14ec49240d8b99a9b84ea1cb8cad3c2c46f11d3956",
    },
}
# The exact updated fixture and consumer were measured before staging either lane.
# https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52697967391
DRAW_PROFILE_PINS = {
    "x86_64": {
        "packaged": "fd27d2948f4654a3da6c3320c234ed98617ad17f28210ddeb6cafb608bcf16ec",
        "allocation": "67c5b9b0c1e954b71631bc181dc5cc10b27ac569f18956d9be6e654144b017c3",
    },
    "aarch64": {
        "packaged": "a0262eb783c979611907bbf13f9fc5167f0d51001df9820c9ae5ce0b4ca8d1bb",
        "allocation": "b34048b0ef344d3a020f5973986e398a56071a374c1b44d4b8d61ac45453d157",
    },
}
# These must be independently measured on each architecture before staging.
# https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52707162774
CHECKED_DRAW_MANIFEST_PINS = {
    "x86_64": "f7b4a4937b22b3f68e9fcac605dbf81cce7d85ff0dcdc6846a43f7c34f2f7546",
    "aarch64": "f101490dde2dd415b374bfb2e40f6785464f3f4dab8af1a0c1d0a1ceca10a277",
}
# Measured with live dispatch and Gfx checks before Splash construction.
# https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52726067814
CHECKED_DRAW_PROFILE_PINS = {
    "x86_64": "b1397219815a43479c11ff2a7b0806fc9317b652ff481c4cc404bc0aebec65b1",
    "aarch64": "a50ccaeff98f46bdbd785ebe7e56755af8757ce8e3a0c1b6f2d0ba076f4c5658",
}

INVALID_PROFILE = "Poppler complete native profile disagreed or was unpinned."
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


def runtime_manifest(records, architecture, from_source, allocation=False, checked_draw=False):
    target, loader, packaged, rebuilt = PINS[architecture]
    contents = records["runtime-digests"]
    expected = ALLOCATION_MANIFEST_PINS.get(architecture) if allocation else (rebuilt if from_source else packaged)
    if checked_draw:
        expected = CHECKED_DRAW_MANIFEST_PINS.get(architecture)
    if hashlib.sha256(contents).hexdigest() != expected:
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


def profile_digest(records, architecture, allocation=False, draw_grant=False, checked_draw=False):
    digest = hashlib.sha256(b"opencharter-poppler-facts-v1\0dpi=144;crop;top-down\0")
    digest.update(architecture.encode("ascii") + b"\0")
    if allocation:
        digest.update(b"opencharter-poppler-allocation-v1\0")
    if draw_grant:
        digest.update(b"opencharter-poppler-draw-grant-v1\0")
    if checked_draw:
        digest.update(b"opencharter-poppler-checked-draw-v1\0")
    for name, contents in records.items():
        digest.update(name.encode("ascii") + b"\0" + hashlib.sha256(contents).digest())
    return digest.digest()


def verified_profile(records, architecture, from_source, allocation=False, draw_grant=False, checked_draw=False):
    lane = "rebuilt" if from_source else "packaged"
    if checked_draw:
        expected = CHECKED_DRAW_PROFILE_PINS.get(architecture)
    elif draw_grant:
        expected = DRAW_PROFILE_PINS.get(architecture, {}).get("allocation" if allocation else lane)
    else:
        expected = ALLOCATION_PROFILE_PINS.get(architecture) if allocation else PROFILE_PINS.get(architecture, {}).get(lane)
    profile = profile_digest(records, architecture, allocation, draw_grant, checked_draw)
    if profile.hex() != expected:
        raise QualificationFailure(INVALID_PROFILE)
    return profile


def check_profile_mismatch(records, architecture, from_source, allocation=False, draw_grant=False, checked_draw=False):
    probe = records["probe"]
    changed_probe = probe[:-1] + bytes([probe[-1] ^ 1])
    changed_records = records | {"probe": changed_probe}
    runtime_manifest(changed_records, architecture, from_source, allocation, checked_draw)
    try:
        verified_profile(changed_records, architecture, from_source, allocation, draw_grant, checked_draw)
    except QualificationFailure as error:
        if str(error) != INVALID_PROFILE:
            raise
    else:
        raise QualificationFailure("Poppler accepted a changed probe with the original runtime manifest.")
    print("Poppler denied a changed probe with the original runtime manifest.")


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
