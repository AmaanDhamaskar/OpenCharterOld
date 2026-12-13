import errno
import json
import mmap
import os
from pathlib import Path
import resource
import signal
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
        PATH="/usr/bin", HOME="/tmp", TMPDIR="/tmp", PWD="/tmp", LC_ALL="C.UTF-8", MALLOC_ARENA_MAX="1"
    )
    assert os.getuid() == os.getgid() == 65534
    assert os.getcwd() == "/tmp"
    for path in (host_file, host_socket, "/home", "/root", "/run", "/proc", "/sys", "/etc/passwd", "/dev/zero"):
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
    for name, value in (("CORE", 0), ("CPU", 12), ("AS", 768 * 2**20), ("FSIZE", 32 * 2**20),
                        ("NPROC", 5), ("MEMLOCK", 0), ("SIGPENDING", 64)):
        assert resource.getrlimit(getattr(resource, "RLIMIT_" + name)) == (value, value)
    stats = os.statvfs("/tmp")
    assert stats.f_blocks * stats.f_frsize == 64 * 2**20
    assert not Path("scratch-marker").exists()
    Path("scratch-marker").write_text("temporary fictional data")
    print("isolated")
elif action == b"memory-limits":
    address_space, tasks = json.loads(payload)
    assert resource.getrlimit(resource.RLIMIT_AS) == (address_space, address_space)
    assert resource.getrlimit(resource.RLIMIT_NPROC) == (tasks, tasks)
    for resource_id, limit in ((resource.RLIMIT_AS, address_space), (resource.RLIMIT_NPROC, tasks)):
        denied(lambda: resource.prlimit(0, resource_id, (limit, limit + 1)), errno.EPERM)
    denied(lambda: os.memfd_create("probe"), errno.EPERM)
    denied(lambda: mmap.mmap(-1, 4096), errno.EPERM)
    children = []
    try:
        for _ in range(tasks):
            try:
                pid = os.fork()
            except OSError as exc:
                assert exc.errno == errno.EAGAIN
                break
            if pid == 0:
                try:
                    denied(lambda: mmap.mmap(-1, address_space, flags=mmap.MAP_PRIVATE), errno.ENOMEM)
                    with mmap.mmap(-1, address_space // 4, flags=mmap.MAP_PRIVATE) as allocation:
                        allocation[0] = 1
                        os.kill(os.getpid(), signal.SIGSTOP)
                except BaseException:
                    os._exit(1)
                os._exit(0)
            assert os.WIFSTOPPED(os.waitpid(pid, os.WUNTRACED)[1])
            children.append(pid)
        else:
            raise AssertionError("process ceiling not enforced")
        assert len(children) == tasks - 2  # The launcher reaper and Python count as tasks.
    finally:
        for pid in children:
            os.kill(pid, signal.SIGCONT)
            assert os.waitpid(pid, 0)[1] == 0
    print("memory bounded")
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
