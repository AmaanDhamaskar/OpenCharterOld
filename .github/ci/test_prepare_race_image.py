"""Test PostgreSQL race image preparation with mocked Docker and backoff."""

import subprocess
import unittest
from unittest.mock import call, patch

import prepare_race_image


IMAGE = "public.ecr.aws/supabase/postgres:17.12.0.006"
RATE_LIMIT = b"Error response from daemon: toomanyrequests: Rate exceeded"
UNAVAILABLE = b"unexpected response status: 503 Service Unavailable"


def docker_result(status, stderr=b""):
    return subprocess.CompletedProcess(["docker"], status, stderr=stderr)


def docker_call(action, timeout, stderr=subprocess.DEVNULL):
    return call(
        ["docker", "--host", "unix:///var/run/docker.sock", "image", action, IMAGE],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=stderr,
        timeout=timeout,
        check=False,
    )


INSPECT = docker_call("inspect", 10)
PULL = docker_call("pull", 90, subprocess.PIPE)


class PrepareRaceImageTests(unittest.TestCase):
    def check_scenario(self, results, commands, waits, message=None):
        with (
            patch.object(prepare_race_image.subprocess, "run", side_effect=results) as run,
            patch.object(prepare_race_image.time, "sleep") as sleep,
        ):
            self.assertEqual(prepare_race_image.main(), message)
            self.assertEqual(run.call_args_list, commands)
            self.assertEqual(sleep.call_args_list, [call(wait) for wait in waits])

    def test_reuses_the_exact_local_image(self):
        self.check_scenario([docker_result(0)], [INSPECT], [])

    def test_retries_a_transient_registry_error_then_checks_local_availability(self):
        for transient_error in (RATE_LIMIT, b"HTTP status code 429", UNAVAILABLE):
            with self.subTest(transient_error=transient_error):
                self.check_scenario(
                    [docker_result(1), docker_result(1, transient_error), docker_result(0), docker_result(0)],
                    [INSPECT, PULL, PULL, INSPECT],
                    [5],
                )

    def test_fails_when_retries_are_exhausted(self):
        self.check_scenario(
            [docker_result(1), docker_result(1, RATE_LIMIT), docker_result(1, UNAVAILABLE), docker_result(1, RATE_LIMIT)],
            [INSPECT, PULL, PULL, PULL],
            [5, 10],
            "Could not pull the pinned PostgreSQL race image after three attempts.",
        )

    def test_fails_when_the_image_is_missing_after_a_successful_pull(self):
        self.check_scenario(
            [docker_result(1), docker_result(0), docker_result(1)],
            [INSPECT, PULL, INSPECT],
            [],
            "The pinned PostgreSQL race image was unavailable after the pull.",
        )

    def test_fails_immediately_on_permanent_errors_with_a_fixed_diagnostic(self):
        for error in (b"denied: synthetic credential detail", b"manifest unknown"):
            with self.subTest(error=error):
                self.check_scenario(
                    [docker_result(1), docker_result(1, error)],
                    [INSPECT, PULL],
                    [],
                    "Could not pull the pinned PostgreSQL race image.",
                )

    def test_fails_closed_on_any_command_timeout(self):
        timed_out = subprocess.TimeoutExpired(["docker"], 10, stderr=b"synthetic registry output")
        cases = (
            ([timed_out], [INSPECT]),
            ([docker_result(1), timed_out], [INSPECT, PULL]),
            ([docker_result(1), docker_result(0), timed_out], [INSPECT, PULL, INSPECT]),
        )
        for results, commands in cases:
            with self.subTest(commands=commands):
                self.check_scenario(
                    results,
                    commands,
                    [],
                    "Preparing the pinned PostgreSQL race image timed out.",
                )

    def test_fails_closed_if_docker_cannot_be_started(self):
        self.check_scenario(
            [OSError("synthetic executable path")],
            [INSPECT],
            [],
            "Could not run Docker to prepare the pinned PostgreSQL race image.",
        )


if __name__ == "__main__":
    unittest.main()
