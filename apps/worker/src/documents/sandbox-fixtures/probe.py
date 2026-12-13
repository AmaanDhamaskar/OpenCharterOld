import errno
import json
import os
from pathlib import Path
import resource
import socket
import subprocess
import sys
import time


def denied(operation, *errors):
    try:
        operation()
    except OSError as exc:
        assert exc.errno in errors
    else:
        raise AssertionError("operation succeeded")


action, _, payload = sys.stdin.buffer.read().partition(b"\0")
if action == b"echo":
    sys.stdout.buffer.write(sys.argv[1].encode() + b"\0" + payload)
elif action == b"isolate":
    host_file, host_socket, abstract, host_pid = json.loads(payload)
    assert sys.argv[1:] == ["inspect"]
    assert dict(os.environ) == dict(
        PATH="/usr/bin", HOME="/tmp", TMPDIR="/tmp", PWD="/tmp", LC_ALL="C.UTF-8"
    )
    assert os.getuid() == os.getgid() == 65534
    assert os.getcwd() == "/tmp"
    for path in (host_file, host_socket, "/home", "/root", "/run", "/proc", "/sys", "/etc/passwd"):
        denied(lambda: os.stat(path), errno.ENOENT)
    denied(lambda: os.kill(host_pid, 0), errno.ESRCH)
    denied(lambda: Path("/write-probe").touch(), errno.EROFS)
    denied(lambda: Path("/usr/lib/write-probe").touch(), errno.EROFS)
    for family in (socket.AF_INET, socket.AF_INET6, socket.AF_VSOCK):
        denied(lambda: socket.socket(family), errno.EPERM)
    with socket.socket(socket.AF_UNIX) as local:
        denied(lambda: local.connect(host_socket), errno.ENOENT)
        denied(lambda: local.connect("\0" + abstract), errno.ECONNREFUSED)
    for descriptor in range(3, 64):
        denied(lambda: os.fstat(descriptor), errno.EBADF)
    for name, value in (("CORE", 0), ("CPU", 12), ("AS", 2**30), ("FSIZE", 32 * 2**20), ("NPROC", 64)):
        assert resource.getrlimit(getattr(resource, "RLIMIT_" + name)) == (value, value)
    stats = os.statvfs("/tmp")
    assert stats.f_blocks * stats.f_frsize == 64 * 2**20
    assert not Path("scratch-marker").exists()
    Path("scratch-marker").write_text("temporary fictional data")
    print("isolated")
elif action == b"timeout":
    subprocess.Popen([sys.executable, "-c", "import time; time.sleep(90)", payload.decode()],
                     start_new_session=True, stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(90)
elif action == b"output-limit" or action == b"overflow":
    for _ in range(24 + (action == b"overflow")):
        sys.stdout.buffer.write(b"x" * 2**20)
elif action == b"failure":
    print("fictional stdout")
    sys.exit("fictional stderr and /sensitive/path")
elif action == b"dependencies":
    for program in ("pdfinfo", "pdftoppm", "pdftotext"):
        subprocess.run([program, "-v"], check=True, capture_output=True)
    if payload:
        Path("source.rtf").write_text(r"{\rtf1\ansi Fictional sandbox document}")
        subprocess.run(["/opt/libreoffice/program/soffice", "--headless",
                        "-env:UserInstallation=file:///tmp/profile", "--convert-to", "pdf",
                        "--outdir", "/tmp", "source.rtf"], check=True, capture_output=True)
        assert Path("source.pdf").read_bytes().startswith(b"%PDF-")
    print("dependencies ready")
else:
    raise AssertionError("unknown synthetic test action")
