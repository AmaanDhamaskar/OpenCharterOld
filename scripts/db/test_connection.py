"""Connect psql to the explicit integration target without putting its URL in argv."""

import os
import shutil
import subprocess
import sys
from urllib.parse import parse_qs, unquote, urlsplit


def main() -> int:
    client = shutil.which("psql")
    if client is None:
        print("Remote database tests require the PostgreSQL psql client.", file=sys.stderr)
        return 2

    try:
        url = urlsplit(os.environ["OPENCHARTER_TEST_DB_URL"])
        tls_mode = parse_qs(url.query).get("sslmode", ["require"])[0]
        if (
            url.scheme not in {"postgres", "postgresql"}
            or not url.hostname
            or not url.username
            or url.password is None
            or not url.path[1:]
            or tls_mode not in {"require", "verify-ca", "verify-full"}
        ):
            raise ValueError
        connection = {
            "PATH": os.environ.get("PATH", ""),
            "HOME": os.environ.get("HOME", ""),
            "PGHOST": url.hostname,
            "PGPORT": str(url.port or 5432),
            "PGUSER": unquote(url.username),
            "PGPASSWORD": unquote(url.password),
            "PGDATABASE": unquote(url.path[1:]),
            "PGSSLMODE": tls_mode,
            "PGCONNECT_TIMEOUT": "10",
        }
        if root_certificate := os.environ.get("PGSSLROOTCERT"):
            connection["PGSSLROOTCERT"] = root_certificate
        result = subprocess.run(
            [client, "-Xqw", "-v", "ON_ERROR_STOP=1"],
            env=connection,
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
