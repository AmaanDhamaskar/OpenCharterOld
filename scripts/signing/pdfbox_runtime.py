"""Install and qualify the pinned PDFBox runtime in disposable, private scratch."""

import argparse
from dataclasses import dataclass
import hashlib
import os
from pathlib import Path
import platform
import re
import resource
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import zipfile


DIRECTORY = Path(__file__).resolve().parent
PDFBOX_VERSION = "3.0.7"
JRE_VERSION = "21.0.13.1+2"
MAVEN_CENTRAL = "https://repo.maven.apache.org/maven2"
TEMURIN = "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2"
MIB = 1024**2


@dataclass(frozen=True)
class Jar:
    group: str
    artifact: str
    version: str
    sha256: str
    notice_suffix: str = ""

    @property
    def filename(self):
        return f"{self.artifact}-{self.version}.jar"

    @property
    def url(self):
        return (
            f"{MAVEN_CENTRAL}/{self.group.replace('.', '/')}/{self.artifact}/"
            f"{self.version}/{self.filename}"
        )


JARS = (
    Jar("org.apache.pdfbox", "pdfbox", PDFBOX_VERSION,
        "7cefa717622330951b4343abf1e5d36bccb11f4ba245d78aaa73251d08fec623"),
    Jar("org.apache.pdfbox", "pdfbox-io", PDFBOX_VERSION,
        "b9a838291978069086efbcd1f62b81b9e4a6016e61dd2c68104ee9f4c2ff997b"),
    Jar("org.apache.pdfbox", "fontbox", PDFBOX_VERSION,
        "8149d9897ab504f7a3f3797d552cd8925ef58149b4de3fb470eb46d747e68f86"),
    Jar("commons-logging", "commons-logging", "1.3.5",
        "6d7a744e4027649fbb50895df9497d109f98c766a637062fe8d2eabbb3140ba4", notice_suffix=".txt"),
)

# Eclipse Adoptium release assets and SHA-256 digests from ADR 0028.
ARCHITECTURES = {
    "x86_64": (
        "x64", "amd64",
        "18f44fab9065217f3ba61d0eef8a7b5f3c3713aa7293001b0d4ac10ede3850f0",
    ),
    "aarch64": (
        "aarch64", "aarch64",
        "52bc58323d9266538a6361a3cf8365fc1186dd9510d7f33f623681c4aabb7e72",
    ),
}


class QualificationFailure(Exception):
    """Fixed diagnostic safe for CI output."""


def select_architecture():
    try:
        libc = os.confstr("CS_GNU_LIBC_VERSION") if sys.platform == "linux" else None
    except (OSError, ValueError):
        libc = None
    if not libc or not libc.startswith("glibc "):
        raise QualificationFailure("PDFBox qualification requires Linux with glibc.")
    arch = platform.machine()
    if arch not in ARCHITECTURES:
        raise QualificationFailure("PDFBox qualification architecture is unsupported.")
    return ARCHITECTURES[arch]


def require_tool(name, command):
    path = shutil.which(command)
    if path is None:
        raise QualificationFailure(f"PDFBox qualification requires {name}.")
    return Path(path).resolve()


def tool_environment(work):
    return {"HOME": str(work), "TMPDIR": str(work), "LC_ALL": "C", "TZ": "UTC"}


def run_tool(command, work, seconds, failure, expected=0, *, capture_stdout=False):
    try:
        result = subprocess.run(
            command, cwd=work, env=tool_environment(work), timeout=seconds,
            stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            stdout=subprocess.PIPE if capture_stdout else subprocess.DEVNULL,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise QualificationFailure(failure) from error
    if result.returncode != expected:
        raise QualificationFailure(failure)
    return result.stdout


def require_curl_version(curl, work):
    failure = "PDFBox qualification requires curl and libcurl 8.4.0 or later."
    banner = run_tool([curl, "-q", "--version"], work, 5, failure, capture_stdout=True)
    versions = re.match(
        rb"curl (\d{1,3}\.\d{1,3}\.\d{1,3}) \([^\r\n]+\) "
        rb"libcurl/(\d{1,3}\.\d{1,3}\.\d{1,3})(?=\s|$)",
        banner,
    )
    if versions is None or any(
        tuple(map(int, version.split(b"."))) < (8, 4, 0) for version in versions.groups()
    ):
        raise QualificationFailure(failure)


def check_sha256(file, expected, label):
    try:
        with file.open("rb") as artifact:
            actual = hashlib.file_digest(artifact, "sha256").hexdigest()
    except OSError as error:
        raise QualificationFailure(f"{label} could not be read.") from error
    if actual != expected:
        raise QualificationFailure(f"{label} SHA-256 mismatch.")


def download(curl, work, filename, url, expected, limit):
    destination = work / filename
    run_tool(
        [
            curl, "-q", "--fail", "--silent", "--location", "--max-redirs", "3",
            "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "10",
            "--max-time", "45", "--max-filesize", str(limit), "--output", destination, url,
        ],
        work, 50, f"{filename} download failed.",
    )
    check_sha256(destination, expected, filename)
    return destination


def check_jar_identity(path, pin):
    message = f"{pin.filename} metadata or notices do not match the pinned runtime."
    properties = f"META-INF/maven/{pin.group}/{pin.artifact}/pom.properties"
    try:
        with zipfile.ZipFile(path) as jar:
            identity = jar.read(properties).decode("ascii").splitlines()
            manifest = jar.read("META-INF/MANIFEST.MF")
            notices = [
                jar.read(f"META-INF/{name}{pin.notice_suffix}") for name in ("LICENSE", "NOTICE")
            ]
    except (KeyError, OSError, UnicodeError, zipfile.BadZipFile) as error:
        raise QualificationFailure(message) from error
    if (
        f"groupId={pin.group}" not in identity
        or f"artifactId={pin.artifact}" not in identity
        or f"version={pin.version}" not in identity
        or any(
            re.match(rb"class-path[ \t]*:", line, re.IGNORECASE)
            for line in manifest.splitlines()
        )
        or not all(notices)
    ):
        raise QualificationFailure(message)


def extract_jre(archive, work):
    unpacked = work / "jre-image"
    unpacked.mkdir(mode=0o700)
    jre = unpacked / f"jdk-{JRE_VERSION}-jre"
    try:
        with tarfile.open(archive, "r:gz") as contents:
            contents.extractall(unpacked, filter="data")
        if list(unpacked.iterdir()) != [jre]:
            raise QualificationFailure("Temurin archive has an unexpected root.")
        release = (jre / "release").read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeError, tarfile.TarError) as error:
        raise QualificationFailure("Temurin extraction or release identification failed.") from error
    runtime_versions = {
        f'JAVA_RUNTIME_VERSION="{JRE_VERSION}"',
        f'JAVA_RUNTIME_VERSION="{JRE_VERSION}-LTS"',
    }
    if (
        'IMPLEMENTOR="Eclipse Adoptium"' not in release
        or not runtime_versions.intersection(release)
        or not (jre / "legal/java.base/LICENSE").is_file()
    ):
        raise QualificationFailure("Temurin identity or notices do not match the pinned runtime.")
    java = jre / "bin/java"
    if not java.is_file() or java.resolve() != java or not os.access(java, os.X_OK):
        raise QualificationFailure("Pinned Temurin executable is unavailable.")
    return jre


def compile_probe(javac, jars, work, classes, source, failure):
    classes.mkdir(mode=0o700)
    run_tool(
        [
            javac, "-J-Xmx128m", "-J-XX:ActiveProcessorCount=2", "-J-XX:-UsePerfData",
            f"-J-Duser.home={work}", f"-J-Djava.io.tmpdir={work}", "--release", "21", "-proc:none",
            "-classpath", os.pathsep.join(map(str, jars)), "-sourcepath", str(classes),
            "-d", classes, source,
        ],
        work, 25, failure,
    )


def java_command(jre, jars, work, classes, entry):
    return [
        jre / "bin/java", "-Xmx96m", "-XX:ActiveProcessorCount=2", "-XX:-UsePerfData",
        "-XX:-CreateCoredumpOnCrash", f"-XX:ErrorFile={work}/java-error-%p.log",
        f"-Duser.home={work}", f"-Djava.io.tmpdir={work}",
        "-Djava.awt.headless=true", "-classpath", os.pathsep.join(map(str, (classes, *jars))),
        entry,
    ]


def smoke(javac, jre, jars, java_arch, work):
    classes = work / "classes"
    compile_probe(
        javac, jars, work, classes, DIRECTORY / "PdfBoxSmoke.java",
        "PDFBox synthetic smoke compilation failed.",
    )
    command = [
        *java_command(jre, jars, work, classes, "PdfBoxSmoke"),
        jre, JRE_VERSION, PDFBOX_VERSION,
    ]
    run_tool(
        [*command, java_arch, *jars],
        work, 15, "Pinned PDFBox smoke test failed.",
    )
    # Exit 2 is reserved for failed identity assertions in the real JVM probe.
    run_tool(
        [*command, "unsupported-test-arch", *jars],
        work, 15, "PDFBox JVM identity rejection control failed.", expected=2,
    )
    run_tool(
        [*command, java_arch, jars[1], *jars[1:]],
        work, 15, "PDFBox class origin rejection control failed.", expected=2,
    )


def install_and_smoke(curl, javac, work, architecture):
    require_curl_version(curl, work)
    release_arch, java_arch, jre_hash = architecture
    archive = f"OpenJDK21U-jre_{release_arch}_linux_hotspot_{JRE_VERSION.replace('+', '_')}.tar.gz"
    jre_archive = download(curl, work, archive, f"{TEMURIN}/{archive}", jre_hash, 80 * MIB)
    jars = []
    for pin in JARS:
        path = download(curl, work, pin.filename, pin.url, pin.sha256, 8 * MIB)
        check_jar_identity(path, pin)
        jars.append(path)
    jre = extract_jre(jre_archive, work)
    smoke(javac, jre, jars, java_arch, work)
    return jre, tuple(jars)


def qualify(parent, javac, after_smoke=None):
    architecture = select_architecture()
    curl = require_tool("curl", "curl")
    compiler = require_tool("javac from a JDK supporting --release 21", javac)
    parent = parent.resolve()
    if parent.is_relative_to(DIRECTORY.parents[1]) or os.pathsep in str(parent):
        raise QualificationFailure("PDFBox scratch parent must be outside the repository and classpath-safe.")
    with tempfile.TemporaryDirectory(dir=parent, prefix="opencharter-pdfbox-") as name:
        work = Path(name)
        installation = install_and_smoke(curl, compiler, work, architecture)
        if after_smoke is not None:
            jre, jars = installation
            after_smoke(compiler, jre, jars, work)


def interrupt(_number, _frame):
    raise QualificationFailure("PDFBox qualification was interrupted.")


def main(after_smoke=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--javac", default="javac", help="Compiler for the qualification probes.")
    parser.add_argument("--work-parent", type=Path, default=Path("/tmp"))
    options = parser.parse_args()
    try:
        os.umask(0o077)
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
            signal.signal(number, interrupt)
        qualify(options.work_parent, options.javac, after_smoke)
    except QualificationFailure as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, ValueError):
        print("PDFBox scratch or cleanup failed.", file=sys.stderr)
        return 1
    print("Pinned Temurin and four PDFBox classpath components qualified.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
