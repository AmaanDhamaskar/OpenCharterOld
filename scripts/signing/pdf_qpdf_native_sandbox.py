"""Run only task-owned synthetic containers and confirm their teardown."""

from contextlib import contextmanager
import csv
import io
import re
import signal
import subprocess
import time
import uuid

from pdf_inspector_qualification import QualificationFailure, interrupted, run


DOCKER = "/usr/bin/docker"
CLEANUP_FAILURE = "Native qpdf sandbox cleanup could not be verified."
SIGNALS = (signal.SIGHUP, signal.SIGINT, signal.SIGTERM)
LABEL = "org.opencharter.qpdf-qualification"


def bind_readonly(source, destination):
    with io.StringIO() as encoded:
        csv.writer(encoded).writerow([
            "type=bind", f"src={source}", f"dst={destination}", "readonly",
        ])
        return ["--mount", encoded.getvalue().removesuffix("\r\n")]


@contextmanager
def defer_interruptions():
    """Let a bounded daemon mutation return before handling a runner signal."""
    pending = []

    def remember(number, _frame):
        pending.append(number)

    handlers = {number: signal.signal(number, remember) for number in SIGNALS}
    try:
        yield
    finally:
        for number, handler in handlers.items():
            signal.signal(number, handler)
    if pending:
        interrupted(pending[0], None)


class Sandbox:
    def __init__(self, work):
        self.work = work
        self.name = f"opencharter-qpdf-{uuid.uuid4().hex}"
        self.tag = f"{self.name}:qualification"
        self.label = f"{LABEL}={self.name}"
        self.containers = set()
        self.provisioning = False
        self.image = None

    def import_image(self, archive):
        failure = "Native qpdf sandbox image import failed."
        with defer_interruptions():
            self.provisioning = True
            identity = run([
                DOCKER, "image", "import", "--change", f"LABEL {self.label}", archive, self.tag,
            ], self.work, failure, offline=False, seconds=60, capture=True).strip()
            self.provisioning = False
        if not re.fullmatch(rb"sha256:[0-9a-f]{64}", identity):
            raise QualificationFailure("Unexpected native qpdf sandbox image identity.")
        self.image = identity.decode("ascii")

    def execute(
        self, role, command, output, failure, *, options=(), seconds=25, file_limit=16384,
        include_stderr=False,
    ):
        name = f"{self.name}-{role}"
        self.containers.add(name)
        with defer_interruptions():
            self.provisioning = True
            run([
                DOCKER, "container", "create", "--name", name, "--label", self.label, "--pull=never",
                "--log-driver", "none", "--network", "none", "--ipc", "none", "--cgroupns", "private",
                "--read-only", "--user", "65532:65532", "--cap-drop", "ALL",
                "--security-opt", "no-new-privileges", "--pids-limit", "16",
                "--memory", "128m", "--memory-swap", "128m", "--cpus", "1",
                "--ulimit", "cpu=5:5", "--ulimit", f"fsize={file_limit}:{file_limit}",
                "--ulimit", "nofile=32:32", "--ulimit", "core=0:0", "--env", "LC_ALL=C",
                *options, self.image, *command,
            ], self.work, failure, offline=False, seconds=10)
            self.provisioning = False
        try:
            with output.open("wb") as stream:
                return subprocess.run([
                    "/usr/bin/prlimit", f"--fsize={file_limit}:{file_limit}", "--",
                    DOCKER, "container", "start", "--attach", name,
                ], cwd=self.work, env={"PATH": "/usr/bin:/bin", "HOME": str(self.work), "LC_ALL": "C"},
                    stdin=subprocess.DEVNULL, stdout=stream,
                    stderr=subprocess.STDOUT if include_stderr else subprocess.DEVNULL,
                    timeout=seconds, check=False, start_new_session=True).returncode
        except (OSError, subprocess.SubprocessError) as error:
            raise QualificationFailure(failure) from error

    def cleanup(self):
        started = time.monotonic()
        deadline = started + 15
        settle = started + (5 if self.provisioning else 0)

        def docker(*parts, capture=False):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise QualificationFailure(CLEANUP_FAILURE)
            return run([DOCKER, *parts], self.work, CLEANUP_FAILURE, offline=False,
                       seconds=min(3, remaining), capture=capture)

        while time.monotonic() < deadline:
            try:
                containers = docker(
                    "container", "ls", "--all", "--filter", f"name=^/{self.name}-",
                    "--format", "{{.Names}}", capture=True,
                ).decode("ascii").splitlines()
                if not set(containers) <= self.containers:
                    raise QualificationFailure(CLEANUP_FAILURE)
                if containers:
                    docker("container", "rm", "--force", *containers)
                else:
                    images = docker(
                        "image", "ls", "--all", "--no-trunc", "--filter", f"label={self.label}",
                        "--format", "{{.Repository}}:{{.Tag}} {{.ID}}", capture=True,
                    ).decode("ascii").splitlines()
                    if images:
                        repository, image_id = images[0].split()
                        if len(images) != 1 or repository not in (self.tag, "<none>:<none>") or not re.fullmatch(
                            r"sha256:[0-9a-f]{64}", image_id,
                        ):
                            raise QualificationFailure(CLEANUP_FAILURE)
                        docker("image", "rm", "--no-prune", self.tag if repository == self.tag else image_id)
                    elif time.monotonic() >= settle and not docker(
                        "image", "ls", "--all", "--filter", f"reference={self.tag}",
                        "--format", "{{.Repository}}:{{.Tag}}", capture=True,
                    ).strip():
                        return
            except (QualificationFailure, ValueError):
                pass
            time.sleep(min(0.2, max(0, deadline - time.monotonic())))
        raise QualificationFailure(CLEANUP_FAILURE)


@contextmanager
def disposable_sandbox(work, archive):
    sandbox = Sandbox(work)
    try:
        sandbox.import_image(archive)
        yield sandbox
    finally:
        with defer_interruptions():
            sandbox.cleanup()
