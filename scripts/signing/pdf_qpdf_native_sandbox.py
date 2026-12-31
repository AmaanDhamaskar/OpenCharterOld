"""Run only task-owned synthetic containers and confirm their teardown."""

from contextlib import contextmanager
import csv
import io
import re
import signal
import subprocess
import tempfile
import time
import uuid

from pdf_inspector_qualification import MIB, QualificationFailure, interrupted


DOCKER = "/usr/bin/docker"
CLEANUP_FAILURE = "Native qpdf sandbox cleanup could not be verified."
SIGNALS = (signal.SIGHUP, signal.SIGINT, signal.SIGTERM)
LABEL = "org.opencharter.qpdf-qualification"
IMAGE_ID = rb"sha256:[0-9a-f]{64}"
CONTAINER_ID = rb"[0-9a-f]{64}"
CLIENT_ADDRESS_SPACE = 8192 * MIB


def client_command(command, file_limit):
    # The Go client reserves virtual address space before allocating its heap.
    # Use a separate address limit for it, while keeping the container's own limits.
    return [
        "/usr/bin/prlimit", "--core=0:0", "--cpu=25:25", "--nofile=256:256",
        f"--as={CLIENT_ADDRESS_SPACE}:{CLIENT_ADDRESS_SPACE}", f"--fsize={file_limit}:{file_limit}", "--",
        "/usr/bin/setpriv", "--no-new-privs", "--", *command,
    ]


def client_environment(work):
    return {
        "PATH": "/usr/bin:/bin", "HOME": str(work), "LC_ALL": "C",
        "GOMAXPROCS": "2", "GOMEMLIMIT": "256MiB",
    }


def run(command, work, failure, *, capture=False, seconds):
    with tempfile.TemporaryFile(dir=work) as diagnostics:
        try:
            child = subprocess.run(
                client_command(command, 128 * MIB), cwd=work, env=client_environment(work),
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                stderr=diagnostics, timeout=seconds, check=False, start_new_session=True,
            )
        except subprocess.TimeoutExpired as error:
            raise QualificationFailure(f"{failure} Docker client deadline expired.") from error
        except (OSError, subprocess.SubprocessError) as error:
            raise QualificationFailure(f"{failure} Docker client invocation failed.") from error
        if child.returncode:
            diagnostics.seek(0)
            error = diagnostics.read(16384)
            if b"runtime:" in error or b"fatal error:" in error:
                detail = "Docker client runtime failed."
            elif b"Error response from daemon:" in error:
                detail = "Docker daemon rejected the operation."
            elif child.returncode < 0:
                detail = "Docker client terminated by a signal."
            else:
                detail = "Docker client returned an error."
            raise QualificationFailure(f"{failure} {detail}")
        return child.stdout if capture else child.returncode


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
        self.pending = None
        self.image = None

    def provision(self, category, operation, target, arguments, identity, failure, seconds):
        with defer_interruptions():
            self.pending = category, operation, target, int(time.time())
            result = run(
                [DOCKER, category, operation, *arguments], self.work, failure,
                seconds=seconds, capture=True,
            ).strip()
            if not re.fullmatch(identity, result):
                raise QualificationFailure(failure)
            self.pending = None
            return result.decode("ascii")

    def import_image(self, archive):
        self.image = self.provision(
            "image", "import", self.tag, ["--change", f"LABEL {self.label}", archive, self.tag],
            IMAGE_ID, "Native qpdf sandbox image import failed.", 60,
        )

    def create(self, role, command, failure, options, file_limit, io_options):
        name = f"{self.name}-{role}"
        self.containers.add(name)
        return self.provision(
            "container", "create", name, [
                "--name", name, "--label", self.label, "--pull=never",
                *io_options,
                "--network", "none", "--ipc", "none", "--cgroupns", "private",
                "--read-only", "--user", "65532:65532", "--cap-drop", "ALL",
                "--security-opt", "no-new-privileges", "--pids-limit", "16",
                "--memory", "128m", "--memory-swap", "128m", "--cpus", "1",
                "--ulimit", "cpu=5:5", "--ulimit", f"fsize={file_limit}:{file_limit}",
                "--ulimit", "nofile=32:32", "--ulimit", "core=0:0", "--env", "LC_ALL=C",
                *options, self.image, *command,
            ], CONTAINER_ID, f"{failure} Container creation could not be confirmed.", 10,
        )

    def confirm_exit(self, container, failure, remaining):
        status = run(
            [DOCKER, "container", "wait", container], self.work,
            f"{failure} Container wait failed.", seconds=remaining(), capture=True,
        ).strip()
        state = run(
            [DOCKER, "container", "inspect", "--format",
             "{{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}} {{json .State.Error}}", container],
            self.work, f"{failure} Container state could not be read.",
            seconds=min(3, remaining()), capture=True,
        ).strip()
        if (
            not re.fullmatch(rb"(?:0|[1-9][0-9]{0,2})", status)
            or int(status) > 255
            or state != b'exited ' + status + b' false ""'
        ):
            raise QualificationFailure(f"{failure} Container exit could not be confirmed.")

        return int(status)

    def execute(
        self, role, command, output, failure, *, options=(), seconds=25, file_limit=16384,
        include_stderr=False,
    ):
        container = self.create(role, command, failure, options, file_limit, [
            "--log-driver", "local", "--log-opt", "mode=blocking",
            "--log-opt", "max-file=1", "--log-opt", f"max-size={2 * file_limit}",
            "--log-opt", "compress=false",
        ])
        deadline = time.monotonic() + seconds

        def remaining():
            budget = deadline - time.monotonic()
            if budget <= 0:
                raise QualificationFailure(f"{failure} Container deadline expired.")
            return budget

        # Confirm the daemon's process status separately from private output.
        run([DOCKER, "container", "start", container], self.work,
            f"{failure} Container start failed.", seconds=min(10, remaining()))
        status = self.confirm_exit(container, failure, remaining)

        capture_failure = f"{failure} Private output capture failed."
        try:
            with output.open("wb") as stream:
                subprocess.run(
                    client_command([DOCKER, "container", "logs", container], file_limit),
                    cwd=self.work, env=client_environment(self.work),
                    stdin=subprocess.DEVNULL, stdout=stream,
                    stderr=subprocess.STDOUT if include_stderr else subprocess.DEVNULL,
                    timeout=remaining(), check=True, start_new_session=True)
        except (OSError, subprocess.SubprocessError) as error:
            raise QualificationFailure(capture_failure) from error
        return status

    def execute_piped(self, role, command, data, failure, *, options=(), seconds=25, output=None):
        container = self.create(
            role, command, failure, options, 16384,
            ["--interactive", "--log-driver", "none"],
        )
        deadline = time.monotonic() + seconds

        def remaining():
            budget = deadline - time.monotonic()
            if budget <= 0:
                raise QualificationFailure(f"{failure} Container deadline expired.")
            return budget

        try:
            attached = subprocess.run(
                client_command([DOCKER, "container", "start", "--attach", "--interactive", container], 16384),
                cwd=self.work, env=client_environment(self.work), input=data,
                stdout=output if output is not None else subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=remaining(), check=False, start_new_session=True,
            )
        except subprocess.TimeoutExpired as error:
            raise QualificationFailure(f"{failure} Attached input exceeded its deadline.") from error
        except (OSError, subprocess.SubprocessError) as error:
            raise QualificationFailure(f"{failure} Attached input failed.") from error
        status = self.confirm_exit(container, failure, remaining)
        if attached.returncode != status:
            raise QualificationFailure(f"{failure} Attached exit status did not match the daemon.")
        return status

    def confirm_provision(self, docker):
        category, operation, target, started = self.pending
        actor = "{{.Actor.ID}}"
        filters = []
        if category == "container":
            actor += " {{.Actor.Attributes.name}}"
            filters = ["--filter", f"container={target}"]
        events = docker(
            "events", "--since", str(started), "--until", str(time.time()),
            "--filter", f"type={category}", "--filter", f"event={operation}", "--filter", f"label={self.label}",
            *filters, "--format", actor, capture=True,
        ).splitlines()
        if category == "image":
            confirmed = len(events) == 1 and re.fullmatch(IMAGE_ID, events[0])
        else:
            confirmed = (
                len(events) == 1 and len(fields := events[0].split()) == 2
                and re.fullmatch(CONTAINER_ID, fields[0]) and fields[1] == target.encode("ascii")
            )
        if confirmed:
            self.pending = None

    def cleanup(self):
        started = time.monotonic()
        deadline = started + 15
        # Reserve five seconds for best-effort removal if the daemon never confirms provisioning.
        confirm_until = deadline - 5

        def docker(*parts, capture=False):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise QualificationFailure(CLEANUP_FAILURE)
            return run([DOCKER, *parts], self.work, CLEANUP_FAILURE,
                       seconds=min(3, remaining), capture=capture)

        while time.monotonic() < deadline:
            try:
                if self.pending and time.monotonic() < confirm_until:
                    try:
                        self.confirm_provision(docker)
                    except (QualificationFailure, ValueError):
                        pass
                    if self.pending:
                        time.sleep(min(0.2, max(0, confirm_until - time.monotonic())))
                        continue
                containers = docker(
                    "container", "ls", "--all", "--no-trunc", "--filter", f"name=^/{self.name}-",
                    "--format", '{{.Names}} {{.ID}} {{.Label "' + LABEL + '"}}', capture=True,
                ).splitlines()
                if containers:
                    identities = []
                    for entry in containers:
                        name, identity, label = entry.split()
                        if (
                            name.decode("ascii") not in self.containers or label != self.name.encode("ascii")
                            or not re.fullmatch(CONTAINER_ID, identity)
                        ):
                            raise QualificationFailure(CLEANUP_FAILURE)
                        identities.append(identity.decode("ascii"))
                    docker("container", "rm", "--force", *identities)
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
                    elif not docker(
                        "image", "ls", "--all", "--filter", f"reference={self.tag}",
                        "--format", "{{.Repository}}:{{.Tag}}", capture=True,
                    ).strip() and self.pending is None:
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
