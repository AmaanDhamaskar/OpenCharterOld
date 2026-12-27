"""Test the verification queue and PostgreSQL race image preparation."""

import re
import subprocess
import unittest
from pathlib import Path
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


class VerifyConcurrencyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        workflow = Path(__file__).resolve().parents[1] / "workflows" / "verify.yml"
        block = re.search(
            r"^concurrency:\n((?: +[^\n]+\n)+)", workflow.read_text(encoding="utf-8"), re.MULTILINE
        )
        # Check the workflow-level policy and capture the operands of its Actions expression.
        # The default queue has one waiting slot. Reject extra keys, including a larger queue.
        cls.policy = re.fullmatch(
            r"  group: >-\n"
            r"\s+\$\{\{ github\.event_name == '(?P<event>[^']+)'"
            r" && github\.run_attempt == '(?P<attempt>[^']+)' &&"
            r"\s+startsWith\(github\.ref, '(?P<prefix>[^']+)'\) &&"
            r"\s+format\('(?P<milestone>[^']+)', github\.ref\) \|\|"
            r"\s+format\('(?P<independent>[^']+)', github\.run_id, github\.run_attempt\) \}\}\n"
            r"  cancel-in-progress: false\n",
            block.group(1) if block else "",
        )
        if cls.policy is None:
            raise AssertionError("verify must use its workflow-level single-slot, non-canceling queue")

    def group(self, event, ref, run_id, attempt="1"):
        policy = self.policy
        # Actions string comparisons, startsWith and concurrency keys ignore case.
        if (
            event.casefold() == policy["event"].casefold()
            and attempt.casefold() == policy["attempt"].casefold()
            and ref.casefold().startswith(policy["prefix"].casefold())
        ):
            return policy["milestone"].format(ref).casefold()
        return policy["independent"].format(run_id, attempt).casefold()

    def test_consecutive_pushes_share_a_group_only_for_the_same_milestone(self):
        m4 = self.group("push", "refs/heads/milestone/M4", "101")
        self.assertEqual(m4, "opencharter-verify-milestone-push-refs/heads/milestone/m4")
        # Case-only aliases share a key. The repository uses one canonical ref per milestone.
        self.assertEqual(self.group("push", "refs/heads/milestone/m4", "102"), m4)
        self.assertEqual(self.group("push", "refs/heads/milestone/M4", "103"), m4)
        self.assertNotEqual(self.group("push", "refs/heads/milestone/M5", "104"), m4)

    def test_main_and_other_refs_are_independent(self):
        for ref in ("refs/heads/main", "refs/heads/milestone-extra/M4", "refs/tags/milestone/M4"):
            with self.subTest(ref=ref):
                self.assertEqual(self.group("push", ref, "105"), "opencharter-verify-run-105-1")
                self.assertEqual(self.group("push", ref, "106"), "opencharter-verify-run-106-1")

    def test_every_pull_request_run_and_rerun_is_independent(self):
        pr = "refs/pull/12/merge"
        self.assertEqual(self.group("pull_request", pr, "107"), "opencharter-verify-run-107-1")
        self.assertEqual(self.group("pull_request", pr, "108"), "opencharter-verify-run-108-1")
        self.assertEqual(self.group("pull_request", pr, "107", "2"), "opencharter-verify-run-107-2")

    def test_milestone_reruns_are_independent_of_the_push_queue(self):
        ref = "refs/heads/milestone/M4"
        self.assertEqual(self.group("push", ref, "101", "2"), "opencharter-verify-run-101-2")
        self.assertEqual(self.group("push", ref, "101", "3"), "opencharter-verify-run-101-3")

    def test_untrusted_ref_text_cannot_choose_a_pull_request_group(self):
        for ref in (
            "refs/heads/milestone/M4",
            "refs/heads/milestone/OPENCHARTER-VERIFY-RUN-109-1",
            "refs/heads/milestone/refs'--||--$(echo)",
        ):
            with self.subTest(ref=ref):
                self.assertEqual(
                    self.group("pull_request", ref, "109"), "opencharter-verify-run-109-1"
                )
                self.assertNotEqual(self.group("push", ref, "110"), "opencharter-verify-run-109-1")


if __name__ == "__main__":
    unittest.main()
