"""Qualify qpdf linkage, layout agreement and admitted frame binding with synthetic PDFs."""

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
from pdf_qpdf_native_fixtures import stage_admitted_frames, stage_fixtures, stage_page_frames
from pdf_qpdf_native_resource_fixtures import stage_resource_frames
from pdf_qpdf_native_payload_fixtures import stage_payload_frames
from pdf_qpdf_native_sandbox import SIGNALS, bind_readonly, disposable_sandbox
from pdf_renderer_inputs import DEBIAN, QPDF_APPIMAGE, QPDF_CLI, fetch, stage_ubuntu_notices
from pdf_renderer_qpdf import (
    EXECUTABLES, LIBRARIES, QPDF_LINK, QPDF_TARGET, RELEASE_NOTICES,
    BundleFailure, compare_bundle, retain_notices,
)

SOURCE = Path(__file__).resolve().parent
ADAPTER = SOURCE.parents[1] / "apps/worker/src/signing"
RELEASE = "https://github.com/qpdf/qpdf/releases/download/v12.4.4"
RECORD = "https://api.github.com/repos/qpdf/qpdf/releases/tags/v12.4.4"
TARBALL = (19774164, "a01a144904e591f075ffb9e9e559efb52996279badd88ac46d662d3bbc5e36ef")
COMPILER = Path("/usr/bin/g++-13")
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

BUNDLE_MEMBERS = (
    {Path("bin") / name for name in EXECUTABLES}
    | {Path("lib") / name for name in LIBRARIES}
    | {QPDF_LINK}
)
APPIMAGE_MEMBERS = BUNDLE_MEMBERS | {Path("share/doc") / notice for notice in RELEASE_NOTICES}
APPIMAGE_FAILURE = "Verified qpdf AppImage extraction failed."
APPIMAGE_EXPORT_LIMIT = 68 * MIB
APPIMAGE_SCRATCH = "/tmp:rw,noexec,nosuid,nodev,size=64m,nr_inodes=4096,uid=65532,gid=65532,mode=0700"
APPIMAGE_MOUNTS = """
has_mount_option() {
    case ",$2," in *,"$1",*) return 0 ;; *) return 1 ;; esac
}
check_mounts() {
    root=0 input=0 scratch=0
    while read -r _ _ _ _ mount options _; do
        case "$mount" in
            /)
                has_mount_option ro "$options" || return 1
                root=$((root + 1))
                ;;
            /qpdf.AppImage)
                has_mount_option ro "$options" || return 1
                input=$((input + 1))
                ;;
            /tmp)
                for flag in rw noexec nosuid nodev; do
                    has_mount_option "$flag" "$options" || return 1
                done
                scratch=$((scratch + 1))
                ;;
        esac
    done < "$1"
    test "$root/$input/$scratch" = 1/1/1
}
"""
APPIMAGE_EXPORT = APPIMAGE_MOUNTS + """
check_mounts /proc/self/mountinfo
test "$(stat -f -c %T .)" = tmpfs
/qpdf.AppImage --appimage-extract >/dev/null 2>&1
for directory in squashfs-root squashfs-root/usr squashfs-root/usr/bin squashfs-root/usr/lib \\
    squashfs-root/usr/share squashfs-root/usr/share/doc squashfs-root/usr/share/doc/qpdf; do
    test -d "$directory" && test ! -L "$directory" || exit 1
done
cd squashfs-root/usr
exec /usr/bin/tar --format=ustar --no-recursion --hard-dereference -cf - -- "$@"
"""


def appimage_options(appimage):
    return [
        "--workdir", "/tmp", "--tmpfs", APPIMAGE_SCRATCH, "--env", "HOME=/tmp", "--env", "TMPDIR=/tmp",
        *bind_readonly(appimage, "/qpdf.AppImage"),
    ]


def check_appimage_sandbox(sandbox, work):
    fixture = work / "appimage-control"
    fixture.write_bytes(b"synthetic\n")
    fixture.chmod(0o444)
    log = work / "appimage-control.log"
    command = [
        "/bin/sh", "-ec", APPIMAGE_MOUNTS + """
            check_mounts /proc/self/mountinfo
            test "$(cat /qpdf.AppImage)" = synthetic
            test ! -e "$1"
            test "$(stat -f -c %T .)" = tmpfs
            if (printf x > /qpdf.AppImage) 2>/dev/null; then exit 1; fi
            if (printf x > /outside-scratch) 2>/dev/null; then exit 1; fi
            printf private > control
            test "$(cat control)" = private
        """, "appimage-control", str(fixture),
    ]
    failure = "Native qpdf AppImage isolation control failed."
    require(sandbox.execute("isolation", command, log, failure, options=appimage_options(fixture)) == 0, failure)


def read_appimage_members(export, upstream):
    failure = "Unexpected qpdf AppImage export inventory."
    seen = set()
    upstream.mkdir()
    with export.open("rb") as data, tarfile.open(fileobj=data, mode="r:") as archive:
        for entry in archive:
            member = Path(entry.name)
            require(entry.name == member.as_posix() and member in APPIMAGE_MEMBERS and member not in seen, failure)
            seen.add(member)
            target = upstream / member
            target.parent.mkdir(parents=True, exist_ok=True)
            if member == QPDF_LINK:
                require(entry.issym() and entry.size == 0 and entry.linkname == QPDF_TARGET.as_posix(), failure)
                target.symlink_to(QPDF_TARGET)
            else:
                limit = 32 * MIB if member in BUNDLE_MEMBERS else MIB
                require(entry.isreg() and 0 < entry.size <= limit, failure)
                with archive.extractfile(entry) as reader, target.open("wb") as output:
                    shutil.copyfileobj(reader, output, length=65536)
        require(seen == APPIMAGE_MEMBERS, failure)
        data.seek(archive.offset)
        max_padding = tarfile.RECORDSIZE + tarfile.BLOCKSIZE
        padding = data.read(max_padding + 1)
        require(
            2 * tarfile.BLOCKSIZE <= len(padding) <= max_padding
            and data.tell() <= APPIMAGE_EXPORT_LIMIT and data.tell() % tarfile.RECORDSIZE == 0
            and not any(padding), failure,
        )


def extract_appimage(appimage, work, architecture):
    revision, size, checksum = DEBIAN[architecture]
    base = work / "appimage-base.tar.gz"
    fetch(
        "https://raw.githubusercontent.com/debuerreotype/docker-debian-artifacts/"
        f"{revision}/trixie/slim/oci/blobs/rootfs.tar.gz", base, size, checksum,
    )
    appimage.chmod(0o555)
    export = work / "appimage-members.tar"
    with disposable_sandbox(work, base) as sandbox:
        check_appimage_sandbox(sandbox, work)
        command = ["/bin/sh", "-ec", APPIMAGE_EXPORT, "appimage-export", *sorted(APPIMAGE_MEMBERS)]
        require(sandbox.execute(
            "extract", command, export, APPIMAGE_FAILURE, options=appimage_options(appimage),
            seconds=30, file_limit=APPIMAGE_EXPORT_LIMIT,
        ) == 0, APPIMAGE_FAILURE)
    upstream = work / "appimage-members"
    read_appimage_members(export, upstream)
    print("Native qpdf AppImage extraction and filesystem isolation controls passed.")
    return upstream


def stage_bundle(archive, appimage, work, architecture):
    expected = {member.as_posix() for member in BUNDLE_MEMBERS}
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
    upstream = extract_appimage(appimage, work, architecture)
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

def qualify_zlib(work, architecture, library):
    failure = "Native zlib package provenance check failed."
    debian_arch = "amd64" if architecture == "x86_64" else "arm64"
    packages = [f"zlib1g:{debian_arch}", f"zlib1g-dev:{debian_arch}"]
    identity = run([
        "/usr/bin/dpkg-query", "-W", "-f=${source:Package} ${source:Version} ${Architecture}\\n", *packages,
    ], work, failure, capture=True).splitlines()
    require(
        len(identity) == 2 and identity[0] == identity[1]
        and re.fullmatch(rb"zlib [0-9A-Za-z.+:~-]{1,64} " + debian_arch.encode(), identity[0]),
        failure,
    )

    def files(package):
        output = run(["/usr/bin/dpkg-query", "-L", package], work, failure, capture=True)
        return {Path(os.fsdecode(line)) for line in output.splitlines()}

    headers = {
        path.resolve(strict=True) for path in files(packages[1])
        if path.is_absolute() and path.name in {"zlib.h", "zconf.h"}
    }
    require({path.name for path in headers} == {"zlib.h", "zconf.h"} and len(headers) == 2
            and all(path.is_file() and path.is_relative_to("/usr/include") for path in headers), failure)
    linked = {path.resolve(strict=True) for path in files(packages[0]) if path.name == library.name}
    require(linked == {library.resolve(strict=True)}, failure)
    require(not run(["/usr/bin/dpkg", "--verify", *packages], work, failure, capture=True), failure)
    for package in ("zlib1g", "zlib1g-dev"):
        notice = Path("/usr/share/doc") / package / "copyright"
        require(notice.is_file() and notice.stat().st_size > 0, failure)
    print(f"Native zlib development and runtime source {identity[0].decode()}.")
    for path in sorted(headers):
        print(f"Native zlib header {path.name} SHA-256 {digest(path)}.")
    return headers


def stage_runtime(work, architecture, libraries, headers, node):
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

    require("libz.so.1" in resolved[qpdf], "Expected qpdf to use the qualified zlib runtime.")
    zlib_headers = qualify_zlib(work, architecture, candidates["libz.so.1"])

    (work / "native_objects.hh").write_text(
        "constexpr char const* native_objects[] = {\n" +
        "".join(f'    "/runtime/{name}",\n' for name in sorted(resolved)) + "};\n", encoding="ascii",
    )
    stage_fixtures(work / "native_layout_fixtures.hh")
    stage_admitted_frames(work / "native_frame_fixtures.hh", node, work)
    stage_page_frames(work / "native_page_fixtures.hh")
    stage_resource_frames(work / "native_resource_fixtures.hh")
    stage_payload_frames(work / "native_payload_fixtures.hh")
    objects = []
    for source in (
        SOURCE / "pdf_qpdf_native_probe.cc", SOURCE / "pdf_qpdf_native_layout_tests.cc",
        ADAPTER / "pdf_qpdf_native_layout.cc", ADAPTER / "pdf_qpdf_native_projection.cc",
        SOURCE / "pdf_qpdf_native_frame_tests.cc", ADAPTER / "pdf_qpdf_native_frame.cc",
        ADAPTER / "pdf_qpdf_native_pages.cc", ADAPTER / "pdf_qpdf_native_resources.cc",
        ADAPTER / "pdf_qpdf_native_payloads.cc", ADAPTER / "pdf_qpdf_native_contents.cc",
    ):
        deps = work / (source.stem + ".d")
        obj = work / (source.stem + ".o")
        run([
            COMPILER, "-std=c++17", "-O2", "-Wall", "-Wextra", "-Werror", "-Wformat=2",
            "-fstack-protector-strong", "-D_FORTIFY_SOURCE=2", "-fPIE", "-I", headers, "-I", work,
            "-I", ADAPTER, "-MD", "-MF", deps, "-c", source, "-o", obj,
        ], work, f"Native qpdf C++17 compilation failed for {source.name}.")
        dependencies = deps.read_text(encoding="ascii").split()
        used_headers = [Path(word) for word in dependencies if "/qpdf/" in word]
        require(
            used_headers and all(header.parent == headers / "qpdf" and header.is_file() for header in used_headers)
            and headers / "qpdf/DLL.h" in used_headers,
            "Unexpected qpdf header dependency.",
        )
        if source.name == "pdf_qpdf_native_payloads.cc":
            used_zlib = {Path(word).resolve(strict=True) for word in dependencies
                         if Path(word).name in {"zlib.h", "zconf.h"}}
            require(used_zlib == zlib_headers, "Unexpected native zlib header dependency.")
        objects.append(obj)
    run([
        COMPILER, "-pie", *objects, runtime / qpdf, runtime / "libz.so.1",
        f"-Wl,-rpath-link,{runtime}", f"-Wl,--dynamic-linker=/runtime/{loader}",
        "-Wl,-z,relro,-z,now", "-o", executable,
    ], work, "Native qpdf probe linking failed.")
    needed, _, metadata = elf(executable, architecture, work)
    require(
        {qpdf, "libz.so.1"} <= needed and
        f"[Requesting program interpreter: /runtime/{loader}]".encode() in metadata,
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

def docker_check(sandbox, role, expected, *, control=None, mount=None, library_path="/runtime"):
    options = ["--env", f"LD_LIBRARY_PATH={library_path}"]
    if mount:
        options.extend(bind_readonly(*mount))
    command = ["/probe"]
    if control:
        command.append(control)
    log = sandbox.work / "runtime.log"
    failure = f"Native qpdf {role} control failed."
    code = sandbox.execute(role, command, log, failure, options=options, include_stderr=True)
    output = log.read_bytes()
    if expected is None:
        require(
            code == 127 and b"error while loading shared libraries: libqpdf.so.30:" in output,
            "Native qpdf missing-library control failed.",
        )
    elif (code, output) != expected:
        if role == "API" and code == 1 and re.fullmatch(
            rb"Native qpdf probe failed \((?:identity|loaded objects|xref comparison|structure|"
                rb"stream comparison|syntax|warning control|recovery control|layout agreement|"
                rb"admitted frame binding|original page agreement|original resource agreement|"
                rb"payload control resources|payload measurements|payload denial control resources|"
                rb"payload denial controls|ordered payload work budget|ordered decoded byte budget|"
                rb"payload pipeline controls|payload cancellation controls|mixed content measurements|"
                rb"mixed content agreement|original content measurements|original content forms|"
                rb"original content lengths|crossed content claims|admitted content agreement|"
                rb"ordered content limits|ordered content denial controls|"
                rb"ordered content raw payload replacement controls|ordered content raw callback bound|"
                rb"unexpected error)\)\.\n", output,
        ):
            raise QualificationFailure(output.decode("ascii").strip())
        raise QualificationFailure(failure)


def exercise(work, runtime, executable):
    # The imported temporary filesystem contains only the verified runtime and the compiled probe.
    archive = work / "native.tar"
    with tarfile.open(archive, "w") as image_files:
        image_files.add(runtime, arcname="runtime")
        image_files.add(executable, arcname="probe")
    success = (
        b"Native qpdf 12.4.4 public API and layout agreement controls passed.\n"
        b"Native admitted frame binding and T99 parity controls passed.\n"
        b"Native original page order, exact geometry and helper agreement controls passed.\n"
        b"Native original resource declaration and typed page binding controls passed.\n"
        b"Native unique stream payload and ordered set budget controls passed.\n"
        b"Native original content occurrences and joined byte bounds passed.\n"
    )
    with disposable_sandbox(work, archive) as sandbox:
        docker_check(sandbox, "API", (0, success))
        docker_check(sandbox, "version", (1, b"Native qpdf probe failed (identity).\n"), control="wrong-version")
        docker_check(sandbox, "xref", (1, b"Native qpdf probe failed (xref comparison).\n"), control="wrong-offset")
        with tempfile.TemporaryDirectory(dir=work) as other:
            altered = Path(other)
            altered.chmod(0o755)
            leaf = QPDF_LINK.name
            shutil.copyfile(runtime / leaf, altered / leaf)
            (altered / leaf).chmod(0o444)
            docker_check(
                sandbox, "drift", (1, b"Native qpdf probe failed (loaded objects).\n"),
                mount=(altered, "/alternate"), library_path="/alternate:/runtime",
            )
            (altered / leaf).unlink()
            for path in runtime.iterdir():
                if path.name != leaf:
                    shutil.copy2(path, altered / path.name)
            docker_check(sandbox, "missing", None, mount=(altered, "/runtime"))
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
        node = Path(os.environ.get("PDF_QPDF_FIXTURE_NODE", ""))
        require(node.is_absolute() and node.is_file(), "Pinned Node binary is required for admitted fixtures.")
        os.umask(0o077)
        for number in SIGNALS:
            signal.signal(number, interrupted)
        with tempfile.TemporaryDirectory(prefix="opencharter-qpdf-", dir=parent) as path:
            work = Path(path)
            source, archive, appimage = verified_release(work, architecture)
            headers = stage_headers(source, work)
            libraries = stage_bundle(archive, appimage, work, architecture)
            runtime, executable = stage_runtime(work, architecture, libraries, headers, node)
            exercise(work, runtime, executable)
        print(f"Qualified the qpdf public C++ API and layout agreement on native Linux {architecture}, {libc}.")
    except QualificationFailure as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, TypeError, tarfile.TarError, zipfile.BadZipFile, subprocess.SubprocessError):
        print("Native qpdf qualification failed while processing verified inputs or the sandbox.", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    sys.exit(main())
