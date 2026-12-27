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
    def check_scenario(self, results, commands, waits, message=None, *, durations=None):
        now = 1000
        outcomes = iter(results)
        runtimes = iter(durations if durations is not None else [0] * len(results))

        def advance(seconds):
            nonlocal now
            now += seconds

        def run_docker(*_args, **_kwargs):
            advance(next(runtimes))
            result = next(outcomes)
            if isinstance(result, Exception):
                raise result
            return result

        with (
            patch.object(prepare_race_image.subprocess, "run", side_effect=run_docker) as run,
            patch.object(prepare_race_image.time, "monotonic", side_effect=lambda: now),
            patch.object(prepare_race_image.time, "sleep", side_effect=advance) as sleep,
            patch.object(prepare_race_image.random, "uniform", return_value=2) as jitter,
        ):
            self.assertEqual(prepare_race_image.main(), message)
            self.assertEqual(run.call_args_list, commands)
            self.assertEqual(sleep.call_args_list, [call(wait) for wait in waits])
            for jitter_call in jitter.call_args_list:
                self.assertEqual(jitter_call, call(0, 3))

    def test_reuses_the_exact_local_image(self):
        self.check_scenario([docker_result(0)], [INSPECT], [])

    def test_recovers_after_three_transient_errors_then_checks_local_availability(self):
        self.check_scenario(
            [
                docker_result(1),
                docker_result(1, RATE_LIMIT),
                docker_result(1, b"HTTP status code 429"),
                docker_result(1, UNAVAILABLE),
                docker_result(0),
                docker_result(0),
            ],
            [INSPECT, PULL, PULL, PULL, PULL, INSPECT],
            [7, 12, 22],
        )

    def test_fails_when_retries_are_exhausted(self):
        self.check_scenario(
            [docker_result(1)] + [docker_result(1, RATE_LIMIT)] * 6,
            [INSPECT] + [PULL] * 6,
            [7, 12, 22, 42, 42],
            "Could not pull the pinned PostgreSQL race image after 6 attempts.",
        )

    def test_stops_when_the_next_wait_would_consume_the_remaining_pull_budget(self):
        self.check_scenario(
            [docker_result(1)] + [docker_result(1, UNAVAILABLE)] * 3,
            [INSPECT] + [PULL] * 3,
            [7, 12],
            "Preparing the pinned PostgreSQL race image timed out.",
            durations=[10, 90, 90, 90],
        )

    def test_shortens_the_last_pull_to_reserve_time_for_local_verification(self):
        self.check_scenario(
            [docker_result(1)] + [docker_result(1, UNAVAILABLE)] * 3 + [docker_result(0), docker_result(0)],
            [INSPECT, PULL, PULL, PULL, docker_call("pull", 9, subprocess.PIPE), INSPECT],
            [7, 12, 22],
            durations=[10, 90, 90, 80, 9, 9],
        )

    def test_fails_if_inspection_completes_after_the_total_deadline(self):
        self.check_scenario(
            [docker_result(1)] + [docker_result(1, UNAVAILABLE)] * 3 + [docker_result(0), docker_result(0)],
            [INSPECT, PULL, PULL, PULL, docker_call("pull", 9, subprocess.PIPE), INSPECT],
            [7, 12, 22],
            "Preparing the pinned PostgreSQL race image timed out.",
            durations=[10, 90, 90, 80, 9, 11],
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
