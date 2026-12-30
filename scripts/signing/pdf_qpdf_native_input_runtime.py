# SPDX-License-Identifier: AGPL-3.0-or-later
"""Stage the synthetic pipe supervisor's site-free CPython in the native image."""

from importlib.util import find_spec
from pathlib import Path, PurePosixPath
import shutil
import sys
import sysconfig
from tarfile import DIRTYPE, SYMTYPE, TarInfo

from pdf_inspector_qualification import MIB, QualificationFailure

INTERPRETERS = {
    "x86_64": "/lib64/ld-linux-x86-64.so.2",
    "aarch64": "/lib/ld-linux-aarch64.so.1",
}
EXTENSIONS = (
    "_blake2", "_md5", "_opcode", "_sha1", "_sha2", "_sha3", "_struct", "_tokenize", "_typing",
    "binascii", "select",
)


def require(condition):
    if not condition:
        raise QualificationFailure("Native pipe interpreter staging disagreed with the pinned runner.")


def copy(source, destination, *, executable=False):
    require(source.is_file() and 0 < source.stat().st_size <= 64 * MIB)
    shutil.copyfile(source, destination)
    destination.chmod(0o555 if executable else 0o444)


def directory(path):
    path.mkdir(exist_ok=True, parents=True)
    for parent in (path, *path.parents):
        parent.chmod(0o755)
        if parent.name == "python":
            break


def stage_pipe_runtime(work, archive, runtime, architecture, adapter, scripts, elf):
    interpreter = INTERPRETERS[architecture]
    py = work / "python"
    bin_dir = py / "bin"
    lib_dir = py / "lib"
    version = f"python{sys.version_info.major}.{sys.version_info.minor}"
    stdlib = lib_dir / version
    extensions = stdlib / "lib-dynload"
    directory(bin_dir)
    directory(extensions)
    prefix = Path(sys.base_prefix).resolve(strict=True)
    source_stdlib = Path(sysconfig.get_path("stdlib")).resolve(strict=True)
    require(source_stdlib.is_relative_to(prefix))
    executable = Path(sys.executable).resolve(strict=True)
    require(executable.is_relative_to(prefix))
    soname = sysconfig.get_config_var("INSTSONAME")
    require(soname == f"lib{version}.so.1.0")
    library = (prefix / "lib" / soname).resolve(strict=True)
    require(library.is_relative_to(prefix))
    native = {path.name for path in runtime.iterdir()}

    def binary(source, destination, *, program=False):
        needed, _, metadata = elf(source, architecture, work)
        require(needed <= native | {soname})
        if program:
            require(f"[Requesting program interpreter: {interpreter}]".encode() in metadata)
        copy(source, destination, executable=program)

    binary(executable, bin_dir / version, program=True)
    binary(library, lib_dir / soname)
    for name in EXTENSIONS:
        spec = find_spec(name)
        require(spec is not None and spec.origin is not None)
        if spec.origin != "built-in":
            extension = Path(spec.origin).resolve(strict=True)
            require(extension.is_relative_to(source_stdlib) and extension.suffix == ".so")
            binary(extension, extensions / extension.name)

    for module in source_stdlib.glob("*.py"):
        copy(module, stdlib / module.name)
    for package in ("collections", "encodings", "importlib", "re"):
        directory(stdlib / package)
        for module in (source_stdlib / package).glob("*.py"):
            copy(module, stdlib / package / module.name)
    copy(source_stdlib / "LICENSE.txt", stdlib / "LICENSE.txt")

    handoff = work / "handoff"
    handoff.mkdir()
    handoff.chmod(0o755)
    copy(scripts / "pdf_qpdf_native_input.py", handoff / "pdf_qpdf_native_input.py")
    for name in ("frame", "preflight", "projection"):
        module = f"pdf_inspector_{name}.py"
        copy(adapter / module, handoff / module)
    archive.add(py, arcname="python")
    archive.add(handoff, arcname="handoff")

    parent = TarInfo(str(PurePosixPath(interpreter).parent).lstrip("/"))
    parent.type, parent.mode = DIRTYPE, 0o755
    archive.addfile(parent)
    loader = TarInfo(interpreter.lstrip("/"))
    loader.type, loader.mode = SYMTYPE, 0o777
    loader.linkname = f"/runtime/{PurePosixPath(interpreter).name}"
    archive.addfile(loader)
