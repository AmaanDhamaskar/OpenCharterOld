"""Prepare the pinned PostgreSQL image for the hosted race checks."""

import re
import subprocess
import sys
import time


IMAGE = "public.ecr.aws/supabase/postgres:17.12.0.006"
MAX_ATTEMPTS = 3
TRANSIENT_REGISTRY_ERROR = re.compile(
    rb"\b(?:toomanyrequests|too many requests|rate limit(?:ed| exceeded)|rate exceeded)\b"
    rb"|\b(?:500 internal server error|502 bad gateway|503 service unavailable|504 gateway timeout)\b"
    rb"|\b(?:http status|status code)[: ]+(?:429|500|502|503|504)\b",
    re.IGNORECASE,
)


def docker_image(action, *, timeout, stderr=subprocess.DEVNULL):
    return subprocess.run(
        ["docker", "--host", "unix:///var/run/docker.sock", "image", action, IMAGE],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=stderr,
        timeout=timeout,
        check=False,
    )


def image_available():
    return docker_image("inspect", timeout=10).returncode == 0


def main():
    try:
        if image_available():
            return None

        for attempt in range(1, MAX_ATTEMPTS + 1):
            # Docker reports registry errors on stderr. Use it only to classify failures.
            result = docker_image("pull", timeout=90, stderr=subprocess.PIPE)
            if result.returncode == 0:
                if image_available():
                    return None
                return "The pinned PostgreSQL race image was unavailable after the pull."
            if not TRANSIENT_REGISTRY_ERROR.search(result.stderr):
                return "Could not pull the pinned PostgreSQL race image."
            if attempt < MAX_ATTEMPTS:
                time.sleep(5 * attempt)
    except subprocess.TimeoutExpired:
        return "Preparing the pinned PostgreSQL race image timed out."
    except OSError:
        return "Could not run Docker to prepare the pinned PostgreSQL race image."

    return "Could not pull the pinned PostgreSQL race image after three attempts."


if __name__ == "__main__":
    sys.exit(main())
