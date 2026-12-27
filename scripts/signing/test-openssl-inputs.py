"""Exercise the OpenSSL installer's input bounds using only synthetic responses."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from threading import Event, Thread


CHECKSUM_LIMIT = 1024
ARCHIVE_LIMIT = 64 * 1024 * 1024
BUILD = Path(__file__).resolve().with_name("build-openssl.sh")


class ControlFailure(Exception):
    pass


class ReleaseHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.requests.append(self.path)
        checksum = self.path == f"/{self.server.archive}.sha256"
        oversized = self.server.oversized == ("checksum" if checksum else "archive")
        self.protocol_version = "HTTP/1.0" if checksum else "HTTP/1.1"
        self.send_response_only(200)
        if not checksum:
            self.send_header("Transfer-Encoding", "chunked")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

        try:
            if self.server.stall:
                self.server.finish.wait(10)
            elif checksum:
                self.wfile.write(self.server.sidecar)
                if oversized:
                    self.wfile.write(b"x" * CHECKSUM_LIMIT)
            else:
                chunk = b"x" * 65536
                frame = b"10000\r\n" + chunk + b"\r\n"
                count = ARCHIVE_LIMIT // len(chunk) + 1 if oversized else 1
                for _ in range(count):
                    self.wfile.write(frame)
                self.wfile.write(b"0\r\n\r\n")
        except (BrokenPipeError, ConnectionResetError):
            pass  # The bounded client can close before reading the whole response.

    def log_message(self, _format, *_args):
        pass


def shim(bin_dir, name, content):
    path = bin_dir / name
    path.write_text("#!/usr/bin/env bash\n" + content, encoding="ascii")
    path.chmod(0o700)


def check_inputs(work, release, digest):
    bin_dir = work / "bin"
    bin_dir.mkdir()
    for name in ("curl", "timeout"):
        if shutil.which(name) is None:
            raise ControlFailure(f"OpenSSL input controls require {name}.")

    shim(bin_dir, "curl", r"""
if [[ $# == 2 && $1 == -q && $2 == --version ]]; then
  if [[ -n "$OPENSSL_TEST_CURL_BANNER" ]]; then
    printf '%s\n' "$OPENSSL_TEST_CURL_BANNER"
    exit 0
  fi
  exec "$OPENSSL_TEST_CURL" "$@"
fi
args=("$@")
last=$(($# - 1))
destination="${args[last-1]}"
args[last]="$OPENSSL_TEST_URL/${args[last]##*/}"
"$OPENSSL_TEST_CURL" "${args[@]}" --proto '=http' --proto-redir '=http' --noproxy '*'
status=$?
if [[ -f "$destination" ]]; then
  printf '%s %s\n' "$status" "$(stat --format=%s -- "$destination")" >> "$OPENSSL_TEST_TRACE"
fi
printf '%s\n' 'Synthetic raw transfer diagnostic.' >&2
exit "$status"
""")
    shim(bin_dir, "timeout", r"""
if [[ "$OPENSSL_TEST_STALL" == 1 && $# -gt 3 && $1 == --signal=KILL &&
      $2 == 30 && $3 == curl && ${!#} == *.sha256 ]]; then
  shift 2
  exec "$OPENSSL_TEST_TIMEOUT" --signal=KILL 2 "$@"
fi
exec "$OPENSSL_TEST_TIMEOUT" "$@"
""")
    shim(bin_dir, "tar", r"""
printf '%s\n' 'Synthetic extraction invocation' > "$OPENSSL_TEST_EXTRACT"
exit 1
""")

    with ThreadingHTTPServer(("127.0.0.1", 0), ReleaseHandler) as server:
        server.archive = f"openssl-{release}.tar.gz"
        server.sidecar = f"{digest} *{server.archive}\n".encode("ascii")
        server.finish = Event()
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            exercise_inputs(work, bin_dir, server)
        finally:
            server.finish.set()
            server.shutdown()
            thread.join()


def exercise_inputs(work, bin_dir, server):
    prefix = work / "output"
    extraction = work / "extraction"
    trace = work / "transfer"
    env = {
        **os.environ,
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "OPENSSL_TEST_CURL": shutil.which("curl"),
        "OPENSSL_TEST_CURL_BANNER": "",
        "OPENSSL_TEST_TIMEOUT": shutil.which("timeout"),
        "OPENSSL_TEST_URL": f"http://127.0.0.1:{server.server_port}",
        "OPENSSL_TEST_TRACE": str(trace),
        "OPENSSL_TEST_EXTRACT": str(extraction),
        "OPENSSL_TEST_STALL": "0",
    }
    archive_path = f"/{server.archive}"
    checksum_path = f"{archive_path}.sha256"

    def expect_failure(message, *args, requests=(), oversized=None, banner="", stall=False, existing=False):
        trace.unlink(missing_ok=True)
        server.requests = []
        server.oversized = oversized
        server.stall = stall
        result = subprocess.run(
            ["bash", BUILD, prefix, *args],
            env={**env, "OPENSSL_TEST_CURL_BANNER": banner, "OPENSSL_TEST_STALL": str(int(stall))},
            cwd=work, stdin=subprocess.DEVNULL, capture_output=True, timeout=8,
        )
        if result.returncode != 1 or result.stdout or result.stderr != (message + "\n").encode():
            raise ControlFailure(f"OpenSSL input control did not produce its expected result. {message}")
        if server.requests != list(requests):
            raise ControlFailure("OpenSSL input control observed unexpected downloads.")
        if extraction.exists() or list(work.glob(".openssl-build.*")):
            raise ControlFailure("OpenSSL input failure reached extraction or left a build workspace.")
        if not existing and (prefix.exists() or prefix.is_symlink()):
            raise ControlFailure("OpenSSL input failure published an installation.")

    for oversized, requests, message, limit in (
        ("checksum", (checksum_path,), "OpenSSL upstream checksum download failed.", CHECKSUM_LIMIT),
        ("archive", (checksum_path, archive_path), "OpenSSL source download failed.", ARCHIVE_LIMIT),
    ):
        expect_failure(message, requests=requests, oversized=oversized)
        status, bytes_written = map(int, trace.read_text(encoding="ascii").splitlines()[-1].split())
        if status == 0 or bytes_written > limit:
            raise ControlFailure("OpenSSL transfer exceeded its streaming size bound.")

    expect_failure("OpenSSL upstream checksum download failed.", requests=(checksum_path,), stall=True)
    server.finish.set()

    for banner in (
        "curl 8.3.0 (synthetic) libcurl/8.4.0",
        "curl 8.4.0 (synthetic) libcurl/8.3.0",
        "curl 8.4.0 (synthetic) libcurl/unknown",
    ):
        expect_failure("OpenSSL source downloads require curl and libcurl 8.4.0 or later.", banner=banner)

    local = work / "oversized.tar.gz"
    with local.open("wb") as archive:
        archive.truncate(ARCHIVE_LIMIT + 1024)
    expect_failure("OpenSSL source archive exceeds the size limit.", local)
    with local.open("r+b") as archive:
        archive.truncate(ARCHIVE_LIMIT)
    expect_failure("OpenSSL source checksum mismatch.", local)
    expect_failure("OpenSSL source archive could not be read.", work / "missing.tar.gz")

    prefix.mkdir()
    sentinel = prefix / "sentinel"
    sentinel.write_bytes(b"Existing private runtime")
    expect_failure("OpenSSL installation prefix already exists.", local, existing=True)
    if list(prefix.iterdir()) != [sentinel] or sentinel.read_bytes() != b"Existing private runtime":
        raise ControlFailure("OpenSSL input controls changed the existing prefix.")


def main():
    try:
        parent, release, digest = sys.argv[1:]
        with tempfile.TemporaryDirectory(dir=parent) as temporary:
            check_inputs(Path(temporary), release, digest)
    except ControlFailure as failure:
        print(failure, file=sys.stderr)
        return 1
    except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
        print("OpenSSL input controls could not finish.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
