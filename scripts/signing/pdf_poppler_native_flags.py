"""Validate the commands and objects from Poppler's offline native build."""

import hashlib
from pathlib import Path
import re
import shlex
import sys


COMPILER = "/usr/bin/g++"
MACHINE = {
    "amd64": {"-march=x86-64", "-mtune=generic", "-msse2", "-mfpmath=sse"},
    "arm64": {"-march=armv8-a", "-mtune=generic"},
}
STRICT = {
    "-fno-fast-math",
    "-fno-unsafe-math-optimizations",
    "-fno-associative-math",
    "-fno-finite-math-only",
    "-ffp-contract=off",
    "-frounding-math",
    "-fexcess-precision=standard",
}
CODEGEN = STRICT | {
    "-fPIC",
    "-fPIE",
    "-fvisibility=hidden",
    "-fvisibility-inlines-hidden",
    "-fno-check-new",
    "-fno-common",
    "-fno-exceptions",
    "-fno-operator-names",
    "-fdiagnostics-color",
    "-fdiagnostics-color=always",
}
CORE = {
    "poppler/Catalog.cc",
    "poppler/Gfx.cc",
    "poppler/GfxState.cc",
    "poppler/Lexer.cc",
    "poppler/PDFDoc.cc",
    "poppler/Page.cc",
    "poppler/SplashOutputDev.cc",
    "utils/pdftoppm.cc",
}
COMMAND = re.compile(r"^\[\d+/\d+\] (/usr/bin/g\+\+ .*)$")


class EvidenceFailure(ValueError):
    """A fixed category for a compiler-evidence denial."""


def require(condition, category):
    if not condition:
        raise EvidenceFailure(category)


def qualify(words, architecture, work):
    require(words[0] == COMPILER, "compiler")
    machine = MACHINE[architecture]
    require({word for word in words if word.startswith("-m")} == machine, "native target")
    require(STRICT <= set(words), "required floating-point flags")
    require(all(not word.startswith("-f") or word in CODEGEN for word in words), "code generation flags")
    require({word for word in words if word.startswith("-O")} == {"-O2"}, "optimization level")
    require(not any(word.startswith(("@", "-X", "-Wp,", "-Wa,", "-specs", "--specs")) for word in words),
            "delegated flags")
    require(words.count("-include") == 1 and words[words.index("-include") + 1] == str(work / "strict-fp.h"),
            "floating-point guard")
    require(words.count("-c") == 1 and words.count("-o") == 1, "compile command")

    source_root = work / "source"
    object_root = work / "compiled"
    try:
        source = Path(words[words.index("-c") + 1]).resolve(strict=True).relative_to(source_root)
        obj = (object_root / words[words.index("-o") + 1]).resolve(strict=True)
    except (OSError, ValueError) as error:
        raise EvidenceFailure("compiler input or output path") from error
    require(obj.is_relative_to(object_root) and obj.is_file() and obj.stat().st_size > 0, "compiler output")
    return source.as_posix(), obj


def evidence(log, architecture, work):
    required = CORE | {f"splash/{path.name}" for path in (work / "source/splash").glob("*.cc")}
    require({"splash/Splash.cc", "splash/SplashBitmap.cc", "splash/SplashState.cc"} <= required, "Splash sources")
    commands = {}
    objects = {}
    for line in log:
        match = COMMAND.match(line.rstrip("\n"))
        if match is None:
            continue
        words = shlex.split(match[1])
        if "-c" not in words:
            continue
        source, obj = qualify(words, architecture, work)
        require(source not in commands and obj not in objects.values(), "duplicate commands")
        commands[source] = shlex.join(words)
        objects[source] = obj
    require(required <= commands.keys(), "required commands")

    command_hash = hashlib.sha256()
    object_hash = hashlib.sha256()
    for source in sorted(commands):
        command_hash.update(f"{source}\0{commands[source]}\n".encode("ascii"))
        with objects[source].open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        object_hash.update(f"{source}\0{digest}\n".encode("ascii"))
    return command_hash.hexdigest(), object_hash.hexdigest()


if __name__ == "__main__":
    try:
        target, root = sys.argv[1:]
        work = Path(root)
        with (work / "compile.log").open(encoding="utf-8", errors="replace") as log:
            commands, objects = evidence(log, target, work)
    except EvidenceFailure as error:
        sys.exit(f"Poppler compiler evidence rejected ({error}).")
    except (IndexError, KeyError, OSError, ValueError):
        sys.exit("Poppler compiler evidence rejected (malformed transcript).")
    print(f"{commands}  fp-commands")
    print(f"{objects}  fp-objects")
