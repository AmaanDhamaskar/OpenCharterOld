#!/usr/bin/env python3
"""Compile the ephemeral fixture runner and exercise the pinned keyless verifier."""

from collections import Counter
from contextlib import contextmanager
from io import BytesIO
import os
from pathlib import Path
import re
import resource
import subprocess
import sys
from tempfile import TemporaryDirectory


CAPACITY = 32_768
CHECK_TIME = "1900000000"
OFFLINE = {
    "LC_ALL": "C",
    "OPENSSL_CONF": "/dev/null",
    "OPENSSL_MODULES": "/dev/null",
    "OPENSSL_ENGINES": "/dev/null",
    "SSL_CERT_FILE": "/dev/null",
    "SSL_CERT_DIR": "/dev/null",
}
NO_DEFAULT_TRUST = ["-no-CAfile", "-no-CApath", "-no-CAstore"]
PEM_CERTIFICATE = re.compile(rb"-----BEGIN CERTIFICATE-----\n.+?-----END CERTIFICATE-----\n", re.S)


class QualificationFailure(Exception):
    pass


def require(condition, message):
    if not condition:
        raise QualificationFailure(message)


def run(args, data=None, fds=(), *, env=OFFLINE, capture=False, quiet=True):
    return subprocess.run(
        args,
        input=data,
        stdin=subprocess.DEVNULL if data is None else None,
        stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
        stderr=subprocess.DEVNULL if quiet else None,
        pass_fds=fds,
        env=env,
        timeout=60,
        check=False,
    )


def read_frame(frames, limit):
    header = frames.read(4)
    size = int.from_bytes(header, "big")
    require(len(header) == 4 and 0 < size <= limit, "Invalid qualification frame.")
    data = frames.read(size)
    require(len(data) == size, "Incomplete qualification frame.")
    return data


@contextmanager
def memory_file(data=b""):
    with os.fdopen(os.memfd_create("cms-qualification", os.MFD_CLOEXEC), "w+b") as file:
        os.fchmod(file.fileno(), 0o600)
        file.write(data)
        file.flush()
        file.seek(0)
        yield file


def fd_path(file):
    return f"/proc/self/fd/{file.fileno()}"


def verify_case(cli, content, der, public_certificates, anchor, expected_count):
    expected = PEM_CERTIFICATE.findall(public_certificates)
    require(len(expected) == expected_count, "Unexpected synthetic certificate count.")
    inspect = [cli, "cms", "-cmsout", "-inform", "DER"]
    canonical = run([*inspect, "-outform", "DER"], der, capture=True)
    require(canonical.returncode == 0 and canonical.stdout == der, "Noncanonical CMS DER.")

    with memory_file() as certs:
        inspection = run([*inspect, "-print", "-certsout", fd_path(certs)],
                         der, (certs.fileno(),), capture=True)
        certs.seek(0)
        embedded = PEM_CERTIFICATE.findall(certs.read())
    require(inspection.returncode == 0 and Counter(embedded) == Counter(expected),
            "CMS certificate set differs from the selected path.")

    attributes = inspection.stdout
    require(
        attributes.count(b"(1.2.840.113549.1.9.4)") == 1
        and attributes.count(b"(1.2.840.113549.1.9.16.2.47)") == 1
        and b"(1.2.840.113549.1.9.16.2.12)" not in attributes
        and b"(1.2.840.113549.1.9.15)" not in attributes,
        "Unexpected CMS signed attributes.",
    )

    verify = [cli, "cms", "-verify", "-binary", "-inform", "DER"]
    with memory_file(expected[0]) as leaf, memory_file(content) as original:
        pinned = [*verify, "-noverify", *NO_DEFAULT_TRUST, "-nointern", "-certfile", fd_path(leaf)]
        pair = (leaf.fileno(), original.fileno())
        good = run([*pinned, "-content", fd_path(original)], der, pair)
        missing = run(pinned, der, (leaf.fileno(),))
        require(good.returncode == 0 and missing.returncode != 0,
                "Pinned keyless verification did not require the original content.")

        with memory_file(anchor) as trust:
            cades = [*verify, "-cades", "-purpose", "any", "-attime", CHECK_TIME,
                     "-CAfile", fd_path(trust), "-no-CApath", "-no-CAstore"]
            qualified = run([*cades, "-content", fd_path(original)],
                            der, (trust.fileno(), original.fileno()))
            require(qualified.returncode == 0, "Keyless CAdES verification failed.")

        changed = content[:-1] + bytes([content[-1] ^ 1])
        with memory_file(changed) as changed_content:
            bad = run([*pinned, "-content", fd_path(changed_content)], der,
                      (leaf.fileno(), changed_content.fileno()))
        require(bad.returncode != 0, "Keyless verification accepted changed content.")


def qualify(prefix):
    directory = Path(__file__).resolve().parent
    native = directory.parent.parent / "packages" / "signing" / "native"
    build_env = {**OFFLINE, "PATH": "/usr/bin:/bin"}
    runtime = run(["/bin/bash", directory / "verify-openssl.sh", prefix], env=build_env)
    require(runtime.returncode == 0, "A qualified OpenSSL prefix is required.")

    with TemporaryDirectory() as scratch:
        fixtures = Path(scratch) / "cms-qualification-fixtures"
        compiler = run([
            "/usr/bin/gcc", "-std=c11", "-Wall", "-Wextra", "-Werror",
            "-I", prefix / "include", "-I", native, native / "bundle-inspection.c",
            native / "certificate-policy.c", native / "cms-qualification.c",
            directory / "cms-qualification-fixtures.c", prefix / "lib" / "libcrypto.a",
            "-pthread", "-ldl", "-o", fixtures,
        ], env=build_env)
        require(compiler.returncode == 0, "CMS qualification fixtures could not be built.")
        linked = run(["/usr/bin/readelf", "-dW", fixtures], capture=True)
        require(linked.returncode == 0 and not re.search(rb"\(NEEDED\).*lib(?:crypto|ssl)\.so", linked.stdout),
                "CMS qualification fixtures depend on an unqualified shared library.")
        generated = run([fixtures], capture=True, quiet=False)
        require(generated.returncode == 0, "Native CMS controls failed.")

    # The issuer process has exited. Only original synthetic bytes, DER and public
    # certificates reach fresh verifier processes, in stdin or anonymous descriptors.
    frames = BytesIO(generated.stdout)
    content = read_frame(frames, 128)
    require(len(content) == 128, "Unexpected synthetic content length.")
    for expected_count in (1, 3):
        der = read_frame(frames, CAPACITY)
        public_certificates = read_frame(frames, CAPACITY)
        anchor = read_frame(frames, CAPACITY)
        verify_case(prefix / "bin" / "openssl", content, der, public_certificates, anchor, expected_count)
    require(not frames.read(1), "Unexpected trailing qualification data.")


def main():
    try:
        require(len(sys.argv) == 2, "A qualified OpenSSL prefix is required.")
        os.umask(0o077)
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        qualify(Path(sys.argv[1]).resolve(strict=True))
    except QualificationFailure as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (OSError, ValueError, subprocess.SubprocessError):
        print("CMS qualification could not complete.", file=sys.stderr)
        return 1
    print("Pinned detached CMS qualification and keyless verification passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
