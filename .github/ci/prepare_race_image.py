"""Prepare the pinned PostgreSQL image for the hosted race checks."""

import random
import re
import subprocess
import sys
import time


IMAGE = "public.ecr.aws/supabase/postgres:17.12.0.006"
# Leave 30 seconds of the six-minute step for process cleanup and runner overhead.
TOTAL_TIMEOUT = 330
INSPECT_TIMEOUT = 10
PULL_TIMEOUT = 90
MAX_ATTEMPTS = 6
INITIAL_BACKOFF = 5
MAX_BACKOFF = 40
MAX_JITTER = 3
TRANSIENT_REGISTRY_ERROR = re.compile(
    rb"\b(?:toomanyrequests|too many requests|rate limit(?:ed| exceeded)|rate exceeded)\b"
    rb"|\b(?:500 internal server error|502 bad gateway|503 service unavailable|504 gateway timeout)\b"
    rb"|\b(?:http status|status code)[: ]+(?:429|500|502|503|504)\b",
    re.IGNORECASE,
)


def docker_image(action, *, timeout, deadline, stderr=subprocess.DEVNULL):
    timeout = min(timeout, deadline - time.monotonic())
    if timeout <= 0:
        raise TimeoutError
    return subprocess.run(
        ["docker", "--host", "unix:///var/run/docker.sock", "image", action, IMAGE],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=stderr,
        timeout=timeout,
        check=False,
    )


def image_available(deadline):
    result = docker_image("inspect", timeout=INSPECT_TIMEOUT, deadline=deadline)
    if time.monotonic() >= deadline:
        raise TimeoutError
    return result.returncode == 0


def main():
    deadline = time.monotonic() + TOTAL_TIMEOUT
    pull_deadline = deadline - INSPECT_TIMEOUT
    try:
        if image_available(deadline):
            return None

        for attempt in range(1, MAX_ATTEMPTS + 1):
            # Docker reports registry errors on stderr. Use it only to classify failures.
            result = docker_image(
                "pull", timeout=PULL_TIMEOUT, deadline=pull_deadline, stderr=subprocess.PIPE
            )
            if result.returncode == 0:
                if image_available(deadline):
                    return None
                return "The pinned PostgreSQL race image was unavailable after the pull."
            if not TRANSIENT_REGISTRY_ERROR.search(result.stderr):
                return "Could not pull the pinned PostgreSQL race image."
            if attempt < MAX_ATTEMPTS:
                delay = min(INITIAL_BACKOFF * 2 ** (attempt - 1), MAX_BACKOFF)
                delay += random.uniform(0, MAX_JITTER)
                if delay >= pull_deadline - time.monotonic():
                    raise TimeoutError
                time.sleep(delay)
    except (subprocess.TimeoutExpired, TimeoutError):
        return "Preparing the pinned PostgreSQL race image timed out."
    except OSError:
        return "Could not run Docker to prepare the pinned PostgreSQL race image."

    return f"Could not pull the pinned PostgreSQL race image after {MAX_ATTEMPTS} attempts."


if __name__ == "__main__":
    sys.exit(main())
