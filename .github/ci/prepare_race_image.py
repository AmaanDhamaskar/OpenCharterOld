"""Prepare the content-pinned PostgreSQL image for the hosted race checks."""

import json
import random
import re
import subprocess
import sys
import time


ECR_REPOSITORY = "public.ecr.aws/supabase/postgres"
HUB_REPOSITORY = "docker.io/supabase/postgres"
IMAGE = f"{ECR_REPOSITORY}:17.12.0.006"
PLATFORM = "linux/amd64"
# See decision 0064 for the release, manifest, and config provenance.
INDEX_DIGEST = "sha256:1fe65f6411963e7aee04b9bbf4dbec784879cf179e447ca54b040454bb01e6a7"
MANIFEST_DIGEST = "sha256:c90f14afa33a8e5f7c2c3be902446fec8b866be4e198abc535cf404e48a466aa"
CONFIG_DIGEST = "sha256:cf266688908652a830fdfa3937d7a42777a34643f0432525976ff5ea2b1c20c1"
ECR_IMAGE = f"{ECR_REPOSITORY}@{MANIFEST_DIGEST}"
HUB_IMAGE = f"{HUB_REPOSITORY}@{MANIFEST_DIGEST}"
# Docker may report Docker Hub references without the docker.io prefix.
VERIFIED_REPO_DIGESTS = {
    f"{repository}@{digest}"
    for repository in (ECR_REPOSITORY, HUB_REPOSITORY, "supabase/postgres")
    for digest in (MANIFEST_DIGEST, INDEX_DIGEST)
}
INSPECT_FORMAT = "[{{json .Id}},{{json .Os}},{{json .Architecture}},{{json .RepoDigests}}]"
IMAGE_NOT_FOUND = re.compile(
    rb"(?:Error response from daemon: |Error: )?No such image: " + re.escape(IMAGE.encode())
)
# Leave 30 seconds of the six-minute step for process cleanup and runner overhead.
TOTAL_TIMEOUT = 330
LOCAL_TIMEOUT = 10
PULL_TIMEOUT = 90
# Keep T72's eight-call ceiling, allowing an initial inspect, a tag and a final inspect.
MAX_ATTEMPTS = 5
INITIAL_BACKOFF = 5
MAX_BACKOFF = 40
MAX_JITTER = 3
TRANSIENT_REGISTRY_ERROR = re.compile(
    rb"\b(?:toomanyrequests|too many requests|rate limit(?:ed| exceeded)|rate exceeded)\b"
    rb"|\b(?:500 internal server error|502 bad gateway|503 service unavailable|504 gateway timeout)\b"
    rb"|\b(?:http status|status code)[: ]+(?:429|500|502|503|504)\b",
    re.IGNORECASE,
)
PERMANENT_REGISTRY_ERROR = re.compile(
    rb"\b(?:unauthorized|forbidden|denied|manifest unknown|not found|insufficient_scope)\b"
    rb"|\b(?:http status|status code)[: ]+(?:401|403|404)\b",
    re.IGNORECASE,
)


class PreparationError(Exception):
    """A fixed diagnostic for an unsuccessful local image operation."""


def docker_image(
    *args, timeout, deadline, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
):
    timeout = min(timeout, deadline - time.monotonic())
    if timeout <= 0:
        raise TimeoutError
    return subprocess.run(
        ["docker", "--host", "unix:///var/run/docker.sock", "image", *args],
        stdin=subprocess.DEVNULL,
        stdout=stdout,
        stderr=stderr,
        timeout=timeout,
        check=False,
    )


def inspect_image(deadline):
    result = docker_image(
        "inspect",
        "--format",
        INSPECT_FORMAT,
        IMAGE,
        timeout=LOCAL_TIMEOUT,
        deadline=deadline,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if time.monotonic() >= deadline:
        raise TimeoutError
    if result.returncode != 0:
        if result.returncode == 1 and IMAGE_NOT_FOUND.fullmatch(result.stderr.strip()):
            return False
        raise PreparationError("Could not inspect the local PostgreSQL race image.")

    try:
        metadata = json.loads(result.stdout)
    except (ValueError, RecursionError):
        metadata = None
    if isinstance(metadata, list) and len(metadata) == 4:
        image_id, os, architecture, repo_digests = metadata
        # The classic image store uses the config digest as its ID. The containerd
        # image store uses the manifest or index digest.
        if (
            image_id in (CONFIG_DIGEST, MANIFEST_DIGEST, INDEX_DIGEST)
            and (os, architecture) == ("linux", "amd64")
            and isinstance(repo_digests, list)
            and all(isinstance(digest, str) for digest in repo_digests)
            and not VERIFIED_REPO_DIGESTS.isdisjoint(repo_digests)
        ):
            return True
    raise PreparationError("The local PostgreSQL race image failed identity verification.")


def main():
    deadline = time.monotonic() + TOTAL_TIMEOUT
    tag_deadline = deadline - LOCAL_TIMEOUT
    pull_deadline = tag_deadline - LOCAL_TIMEOUT
    source = ECR_IMAGE
    try:
        if inspect_image(deadline):
            return None

        for attempt in range(1, MAX_ATTEMPTS + 1):
            # Docker reports registry errors on stderr. Use it only to classify failures.
            result = docker_image(
                "pull",
                "--platform",
                PLATFORM,
                source,
                timeout=PULL_TIMEOUT,
                deadline=pull_deadline,
                stderr=subprocess.PIPE,
            )
            if result.returncode == 0:
                tagged = docker_image(
                    "tag", source, IMAGE, timeout=LOCAL_TIMEOUT, deadline=tag_deadline
                )
                if tagged.returncode != 0:
                    return "Could not name the pinned PostgreSQL race image for local use."
                if inspect_image(deadline):
                    return None
                return "The pinned PostgreSQL race image was unavailable after the pull."

            if (
                PERMANENT_REGISTRY_ERROR.search(result.stderr)
                or not TRANSIENT_REGISTRY_ERROR.search(result.stderr)
            ):
                return "Could not pull the pinned PostgreSQL race image."
            if attempt < MAX_ATTEMPTS:
                delay = min(INITIAL_BACKOFF * 2 ** (attempt - 1), MAX_BACKOFF)
                delay += random.uniform(0, MAX_JITTER)
                if delay >= pull_deadline - time.monotonic():
                    raise TimeoutError
                time.sleep(delay)
                source = HUB_IMAGE if source == ECR_IMAGE else ECR_IMAGE
    except PreparationError as error:
        return str(error)
    except (subprocess.TimeoutExpired, TimeoutError):
        return "Preparing the pinned PostgreSQL race image timed out."
    except OSError:
        return "Could not run Docker to prepare the pinned PostgreSQL race image."

    return f"Could not pull the pinned PostgreSQL race image after {MAX_ATTEMPTS} attempts."


if __name__ == "__main__":
    sys.exit(main())
