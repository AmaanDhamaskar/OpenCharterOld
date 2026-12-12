"""Connect psql to the explicit integration target without putting its URL in argv."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from urllib.parse import parse_qsl, unquote, urlsplit


TCP_AUTHORITY = re.compile(r"(?:[a-zA-Z0-9_.-]+|\[[a-fA-F0-9:.]+\])(?::[0-9]+)?")
TLS_MODES = {"require", "verify-ca", "verify-full"}


def decode_field(value: str) -> str:
    if re.search(r"%(?![0-9a-fA-F]{2})", value):
        raise ValueError
    decoded = unquote(value, errors="strict")
    if not decoded or "\x00" in decoded:
        raise ValueError
    return decoded


def connection_environment(raw_url: str) -> dict[str, str]:
    # urlsplit silently strips some whitespace and ignores an empty fragment.
    if "#" in raw_url or any(
        char.isspace() or ord(char) < 32 or ord(char) == 127 for char in raw_url
    ):
        raise ValueError
    url = urlsplit(raw_url)
    # Require a single TCP target. libpq also accepts socket paths and host lists.
    if (
        url.scheme not in {"postgres", "postgresql"}
        or url.netloc.count("@") != 1
        or not TCP_AUTHORITY.fullmatch(url.netloc.rsplit("@", 1)[1])
        or not url.hostname
        or url.port == 0
    ):
        raise ValueError

    tls_mode = "require"
    if "?" in raw_url:
        options = parse_qsl(
            url.query, keep_blank_values=True, strict_parsing=True, errors="strict"
        )
        if len(options) != 1 or options[0][0] != "sslmode":
            raise ValueError
        tls_mode = options[0][1]
        if tls_mode not in TLS_MODES:
            raise ValueError

    connection = {
        "PATH": os.environ.get("PATH", ""),
        "HOME": os.environ.get("HOME", ""),
        "PGHOST": url.hostname,
        "PGPORT": str(url.port or 5432),
        "PGUSER": decode_field(url.username or ""),
        "PGPASSWORD": decode_field(url.password or ""),
        "PGDATABASE": decode_field(url.path[1:]),
        # Block libpq's default password and client certificate files.
        "PGPASSFILE": os.devnull,
        "PGSSLCERT": os.path.join(os.devnull, "postgresql.crt"),
        "PGSSLMODE": tls_mode,
        # libpq can otherwise prefer GSS encryption even with sslmode set.
        "PGGSSENCMODE": "disable",
        "PGCONNECT_TIMEOUT": "10",
    }
    if root_certificate := os.environ.get("PGSSLROOTCERT"):
        connection["PGSSLROOTCERT"] = root_certificate
    return connection


def main() -> int:
    client = shutil.which("psql")
    if client is None:
        print("Remote database tests require the PostgreSQL psql client.", file=sys.stderr)
        return 2

    try:
        result = subprocess.run(
            [client, "-Xqw", "-v", "ON_ERROR_STOP=1"],
            env=connection_environment(os.environ["OPENCHARTER_TEST_DB_URL"]),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    except (KeyError, ValueError, OSError):
        print("Could not configure the remote test connection.", file=sys.stderr)
        return 2

    if result.returncode:
        print(
            "Remote database tests failed. Check connectivity, database emptiness and local test results.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
