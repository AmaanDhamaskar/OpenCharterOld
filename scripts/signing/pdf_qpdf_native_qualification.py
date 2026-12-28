"""Qualify direct linkage to qpdf using pinned inputs and a fixed synthetic PDF."""

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import tempfile
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_pins import ARCHITECTURES, QPDF
from pdf_inspector_qualification import (
    CURL, MIB, READELF, QualificationFailure, check_host, interrupted, require_bounded_curl, run,
)
from pdf_renderer_inputs import QPDF_APPIMAGE, QPDF_CLI, fetch, stage_ubuntu_notices
from pdf_renderer_qpdf import EXECUTABLES, LIBRARIES, QPDF_LINK, BundleFailure, compare_bundle, retain_notices

SOURCE = Path(__file__).resolve().parent
RELEASE = "https://github.com/qpdf/qpdf/releases/download/v12.4.4"
RECORD = "https://api.github.com/repos/qpdf/qpdf/releases/tags/v12.4.4"
TARBALL = (19774164, "a01a144904e591f075ffb9e9e559efb52996279badd88ac46d662d3bbc5e36ef")
COMPILER = Path("/usr/bin/g++-13")
DOCKER = "/usr/bin/docker"
ELF_MACHINE = {"x86_64": b"Advanced Micro Devices X86-64", "aarch64": b"AArch64"}
LOADER = {"x86_64": "ld-linux-x86-64.so.2", "aarch64": "ld-linux-aarch64.so.1"}
SYSTEM = {
    "libc.so.6": "libc6", "libm.so.6": "libc6", "libmvec.so.1": "libc6",
    "libpthread.so.0": "libc6", "libdl.so.2": "libc6", "librt.so.1": "libc6",
    "libstdc++.so.6": "libstdc++6", "libgcc_s.so.1": "libgcc-s1", "libz.so.1": "zlib1g",
    "libatomic.so.1": "libatomic1", "libgmp.so.10": "libgmp10",
}

def require(condition, reason):
    if not condition:
        raise QualificationFailure(reason)

def verified_release(work, architecture):
    require(QPDF == "12.4.4", "Native qpdf release pin differs from T74.")
    require_bounded_curl(work)
    source, archive, appimage = (
        f"qpdf-{QPDF}.tar.gz", f"qpdf-{QPDF}-bin-linux-{architecture}.zip",
        f"qpdf-{QPDF}-{architecture}.AppImage",
    )
    record = json.loads(run([
        CURL, "-q", "--fail", "--silent", "--proto", "=https", "--noproxy", "*",
        "--connect-timeout", "5", "--max-time", "20", "--max-filesize", str(MIB), RECORD,
    ], work, "Official qpdf asset record unavailable.", offline=False, capture=True, seconds=22))
    require(
        record["tag_name"] == "v12.4.4" and not record["draft"] and not record["prerelease"],
        "Unexpected official qpdf release identity.",
    )
    for name, (size, digest) in zip(
        (source, archive, appimage), (TARBALL, QPDF_CLI[architecture], QPDF_APPIMAGE[architecture]), strict=True,
    ):
        matches = [a for a in record["assets"] if a["name"] == name]
        url = f"{RELEASE}/{name}"
        require(
            len(matches) == 1 and
            (matches[0]["size"], matches[0]["digest"], matches[0]["browser_download_url"])
            == (size, f"sha256:{digest}", url),
            "Pinned qpdf assets did not match the official release record.",
        )
        fetch(url, work / name, size, digest, release=True)
    return work / source, work / archive, work / appimage

def stage_headers(tarball, work):
    directory = work / "include/qpdf"
    directory.mkdir(parents=True)
    seen = set()
    total = 0
    with tarfile.open(tarball, "r|gz") as archive:
        for entry in archive:
            parts = PurePosixPath(entry.name).parts
            total += entry.size
            require(
                parts and parts[0] == "qpdf-12.4.4" and ".." not in parts and parts not in seen
                and len(seen) < 12000 and 0 <= total <= 256 * MIB,
                "Unexpected qpdf source archive inventory.",
            )
            seen.add(parts)
            if (
                len(parts) != 4 or parts[1:3] != ("include", "qpdf")
                or not re.fullmatch(r"[A-Za-z0-9_-]+\.(?:h|hh)", parts[3])
            ):
                continue
            empty_generated_header = parts[3] == "auto_job_c_limits.hh" and entry.size == 0
            require(
                entry.isfile() and (empty_generated_header or 0 < entry.size <= MIB),
                "Unexpected qpdf public header type or size.",
            )
            with archive.extractfile(entry) as reader:
                (directory / parts[3]).write_bytes(reader.read())
    require(
        all((directory / name).is_file() for name in ("DLL.h", "QPDF.hh", "QPDFPageDocumentHelper.hh"))
        and len(list(directory.glob("*"))) <= 128,
        "Expected the source release's public headers.",
    )
    return directory.parent

def stage_bundle(archive, appimage, work, architecture):
    expected = {f"bin/{name}" for name in EXECUTABLES} | {f"lib/{name}" for name in LIBRARIES}
    expected.add(QPDF_LINK.as_posix())
    with zipfile.ZipFile(archive) as source:
        entries = source.infolist()
        names = {member.filename for member in entries}
        require(
            len(entries) == len(names) and names - {"bin/", "lib/"} == expected and
            all(member.file_size <= 32 * MIB for member in entries),
            "Unexpected qpdf ZIP inventory.",
        )
    bundle = work / "qpdf"
    run(["/usr/bin/unzip", "-q", archive, "-d", bundle], work, "Verified qpdf ZIP extraction failed.")
    appimage.chmod(0o500)
    extracted = work / "appimage"
    extracted.mkdir()
    run([appimage, "--appimage-extract"], extracted, "Verified qpdf AppImage extraction failed.", seconds=30)
    upstream = extracted / "squashfs-root/usr"
    try:
        compare_bundle(upstream, bundle=bundle)
        retain_notices(upstream, notices=work / "upstream-notices")
    except BundleFailure as failure:
        raise QualificationFailure("Native qpdf ZIP and AppImage provenance comparison failed.") from failure
    stage_ubuntu_notices(work, architecture, bundle)
    return bundle / "lib"

def elf(path, architecture, work):
    metadata = run(
        [READELF, "-W", "-h", "-d", "-l", path], work, "Native ELF inspection failed.", capture=True,
    )
    require(
        re.search(rb"Class:\s+ELF64\b", metadata) and
        re.search(rb"Machine:\s+" + re.escape(ELF_MACHINE[architecture]) + rb"\n", metadata),
        "Unexpected native ELF architecture.",
    )
    needed = {name.decode("ascii") for name in re.findall(rb"\(NEEDED\).*\[([^\]]+)\]", metadata)}
    soname = re.findall(rb"\(SONAME\).*\[([^\]]+)\]", metadata)
    return needed, soname, metadata

def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()

def stage_runtime(work, architecture, libraries, headers):
    compiler = COMPILER.resolve(strict=True)
    target = f"{architecture}-linux-gnu"
    elf(compiler, architecture, work)
    failure = "Native compiler identity check failed."
    compiler_version = run([COMPILER, "-dumpfullversion"], work, failure, capture=True).strip()
    compiler_target = run([COMPILER, "-dumpmachine"], work, failure, capture=True).strip()
    require(
        re.fullmatch(rb"13\.\d+\.\d+", compiler_version) and compiler_target == target.encode(),
        "Expected the native GNU C++ 13 compiler.",
    )
    system_directory = Path("/usr/lib") / target
    cxx = system_directory / "libstdc++.so.6"
    compiler_runtime = run([COMPILER, "-print-file-name=libstdc++.so.6"], work, failure, capture=True).strip()
    require(
        Path(os.fsdecode(compiler_runtime)).resolve(strict=True) == cxx.resolve(strict=True),
        "Compiler C++ runtime identity check failed.",
    )

    runtime = work / "runtime"
    runtime.mkdir()
    runtime.chmod(0o755)
    executable = work / "probe"
    loader = LOADER[architecture]
    qpdf = QPDF_LINK.name
    bundled = {qpdf if name == "libqpdf.so.30.4.4" else name for name in LIBRARIES}
    candidates = {name: libraries / name for name in bundled}
    candidates.update({name: system_directory / name for name in set(SYSTEM) | {loader}})
    resolved = {}
    pending = bundled | {loader, "libstdc++.so.6"}
    while pending:
        name = pending.pop()
        require(name in candidates, "Unexpected native qpdf dependency.")
        source = candidates[name].resolve(strict=True)
        expected_parent = libraries if name in bundled else system_directory
        require(
            source.parent == expected_parent and stat.S_ISREG(source.stat().st_mode)
            and 0 < source.stat().st_size <= 32 * MIB,
            "Unexpected native library file identity.",
        )
        needed, soname, _ = elf(source, architecture, work)
        require(soname == [name.encode()], "Unexpected native library SONAME.")
        resolved[name] = needed
        pending.update(needed - resolved.keys())
        shutil.copyfile(source, runtime / name)
        (runtime / name).chmod(0o555 if name == loader else 0o444)

    (work / "native_objects.hh").write_text(
        "constexpr char const* native_objects[] = {\n" +
        "".join(f'    "/runtime/{name}",\n' for name in sorted(resolved)) + "};\n", encoding="ascii",
    )
    deps = work / "headers.d"
    run([
        COMPILER, "-std=c++17", "-O2", "-Wall", "-Wextra", "-Werror", "-Wformat=2",
        "-fstack-protector-strong", "-D_FORTIFY_SOURCE=2", "-fPIE", "-pie", "-I", headers, "-I", work,
        "-MD", "-MF", deps, SOURCE / "pdf_qpdf_native_probe.cc", runtime / qpdf,
        f"-Wl,-rpath-link,{runtime}", f"-Wl,--dynamic-linker=/runtime/{loader}",
        "-Wl,-z,relro,-z,now", "-o", executable,
    ], work, "Native qpdf C++17 compilation failed.")
    used_headers = [Path(word) for word in deps.read_text(encoding="ascii").split() if "/qpdf/" in word]
    require(
        used_headers and all(header.parent == headers / "qpdf" and header.is_file() for header in used_headers)
        and headers / "qpdf/DLL.h" in used_headers,
        "Unexpected qpdf header dependency.",
    )
    needed, _, metadata = elf(executable, architecture, work)
    require(
        qpdf in needed and f"[Requesting program interpreter: /runtime/{loader}]".encode() in metadata,
        "Unexpected native probe linkage.",
    )
    closure = needed | {loader}
    while True:
        require(closure.issubset(resolved), "Unexpected native probe dependency.")
        expanded = closure.union(*(resolved[name] for name in closure))
        if expanded == closure:
            break
        closure = expanded
    require(closure == set(resolved), "Native probe did not use the complete expected library inventory.")
    print(f"GNU C++ {compiler_version.decode()} {target}, compiler SHA-256 {digest(compiler)}.")
    print(f"qpdf {QPDF} {qpdf}, native library SHA-256 {digest(runtime / qpdf)}.")
    packages = {SYSTEM.get(name, "libc6") for name in closure - bundled}
    for package in sorted(packages):
        notice = Path("/usr/share/doc") / package / "copyright"
        require(notice.is_file() and notice.stat().st_size > 0, "A native system library notice was absent.")
        identity = run([
            "/usr/bin/dpkg-query", "-W", "-f=${Version}", package,
        ], work, "Native system package identity unavailable.", capture=True)
        require(re.fullmatch(rb"[0-9A-Za-z.+:~\-]{1,64}", identity), "Unexpected native system package identity.")
        print(f"Native system package {package} {identity.decode()}.")
    for name in sorted(closure - bundled):
        print(f"Native runtime {name} SHA-256 {digest(runtime / name)}.")
    executable.chmod(0o555)
    return runtime, executable

def docker_check(work, image, tag, expected, *, control=None, mount=None, library_path="/runtime"):
    name = f"{work.name}-{tag}"
    command = [
        "/usr/bin/prlimit", "--fsize=16384:16384", "--", DOCKER, "run", "--rm", "--name", name, "--pull=never",
        "--log-driver", "none", "--network", "none", "--ipc", "none", "--cgroupns", "private",
        "--read-only", "--user", "65532:65532", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--pids-limit", "16", "--memory", "128m", "--memory-swap", "128m", "--cpus", "1",
        "--ulimit", "cpu=5:5", "--ulimit", "fsize=16384:16384", "--ulimit", "nofile=32:32",
        "--ulimit", "core=0:0", "--env", f"LD_LIBRARY_PATH={library_path}", "--env", "LC_ALL=C",
    ]
    if mount:
        command.extend(["--mount", f"type=bind,src={mount[0]},dst={mount[1]},readonly"])
    command.extend([image, "/probe"])
    if control:
        command.append(control)
    log = work / "runtime.log"
    env = {"PATH": "/usr/bin:/bin", "HOME": str(work), "LC_ALL": "C"}
    try:
        with log.open("wb") as output:
            result = subprocess.run(
                command, cwd=work, env=env, stdin=subprocess.DEVNULL,
                stdout=output, stderr=subprocess.STDOUT, timeout=25, check=False,
            )
        output = log.read_bytes()
        if expected is None:
            require(
                result.returncode == 127 and b"error while loading shared libraries: libqpdf.so.30:" in output,
                "Native qpdf missing-library control failed.",
            )
        elif (result.returncode, output) != expected:
            if tag == "API" and result.returncode == 1 and re.fullmatch(
                rb"Native qpdf probe failed \((?:identity|loaded objects|xref comparison|structure|"
                rb"stream comparison|syntax|warning control|recovery control|unexpected error)\)\.\n", output,
            ):
                raise QualificationFailure(output.decode("ascii").strip())
            raise QualificationFailure(f"Native qpdf {tag} control failed.")
    finally:
        run([DOCKER, "rm", "-f", name], work, "Native qpdf sandbox cleanup failed.",
            offline=False, seconds=10, expected=(0, 1))

def exercise(work, runtime, executable):
    # The imported temporary filesystem contains only the verified runtime and the compiled probe.
    archive = work / "native.tar"
    with tarfile.open(archive, "w") as image_files:
        image_files.add(runtime, arcname="runtime")
        image_files.add(executable, arcname="probe")
    image = run(
        [DOCKER, "import", archive], work, "Native qpdf sandbox image import failed.",
        offline=False, seconds=60, capture=True,
    ).strip().decode("ascii")
    require(re.fullmatch(r"sha256:[0-9a-f]{64}", image), "Unexpected native qpdf sandbox image identity.")
    success = b"Native qpdf 12.4.4 public API controls passed.\n"
    try:
        docker_check(work, image, "API", (0, success))
        docker_check(work, image, "version", (1, b"Native qpdf probe failed (identity).\n"), control="wrong-version")
        docker_check(work, image, "xref", (1, b"Native qpdf probe failed (xref comparison).\n"), control="wrong-offset")
        with tempfile.TemporaryDirectory(dir=work) as other:
            altered = Path(other)
            altered.chmod(0o755)
            leaf = QPDF_LINK.name
            shutil.copyfile(runtime / leaf, altered / leaf)
            (altered / leaf).chmod(0o444)
            docker_check(
                work, image, "drift", (1, b"Native qpdf probe failed (loaded objects).\n"),
                mount=(altered, "/alternate"), library_path="/alternate:/runtime",
            )
            (altered / leaf).unlink()
            for path in runtime.iterdir():
                if path.name != leaf:
                    shutil.copy2(path, altered / path.name)
            docker_check(work, image, "missing", None, mount=(altered, "/runtime"))
    finally:
        run([DOCKER, "image", "rm", image], work, "Native qpdf sandbox image cleanup failed.", offline=False)
    print(success.decode().strip())
    print("Native qpdf version, xref, dependency drift, missing-library and fixed diagnostic controls passed.")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-parent", type=Path, required=True)
    parser.add_argument("--expected-architecture", choices=ARCHITECTURES, required=True)
    args = parser.parse_args()
    try:
        architecture, libc = check_host(args.expected_architecture)
        parent = args.work_parent.resolve(strict=True)
        require(not parent.is_relative_to(SOURCE.parents[1]), "Native scratch must be outside the repository.")
        os.umask(0o077)
        for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
            signal.signal(number, interrupted)
        with tempfile.TemporaryDirectory(prefix="opencharter-qpdf-", dir=parent) as path:
            work = Path(path)
            source, archive, appimage = verified_release(work, architecture)
            headers = stage_headers(source, work)
            libraries = stage_bundle(archive, appimage, work, architecture)
            runtime, executable = stage_runtime(work, architecture, libraries, headers)
            exercise(work, runtime, executable)
        print(f"Qualified the qpdf public C++ API on native Linux {architecture}, {libc}.")
    except QualificationFailure as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, TypeError, tarfile.TarError, zipfile.BadZipFile, subprocess.SubprocessError):
        print("Native qpdf qualification failed while processing verified inputs or the sandbox.", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    sys.exit(main())
