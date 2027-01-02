"""Test the verification queue and PostgreSQL race image preparation."""

import json
import re
import subprocess
import unittest
from pathlib import Path
from unittest.mock import call, patch

import prepare_race_image


IMAGE = "public.ecr.aws/supabase/postgres:17.12.0.006"
INDEX = "sha256:1fe65f6411963e7aee04b9bbf4dbec784879cf179e447ca54b040454bb01e6a7"
MANIFEST = "sha256:c90f14afa33a8e5f7c2c3be902446fec8b866be4e198abc535cf404e48a466aa"
CONFIG = "sha256:cf266688908652a830fdfa3937d7a42777a34643f0432525976ff5ea2b1c20c1"
ECR_REPOSITORY = "public.ecr.aws/supabase/postgres"
ECR_IMAGE = f"{ECR_REPOSITORY}@{MANIFEST}"
HUB_IMAGE = f"docker.io/supabase/postgres@{MANIFEST}"
HUB_LOCAL_IMAGE = f"supabase/postgres@{MANIFEST}"
RATE_LIMIT = b"Error response from daemon: toomanyrequests: Rate exceeded"
UNAVAILABLE = b"unexpected response status: 503 Service Unavailable"
MISSING = f"Error response from daemon: No such image: {IMAGE}\n".encode()
UNVERIFIED = "The local PostgreSQL race image failed identity verification."
TIMEOUT = "Preparing the pinned PostgreSQL race image timed out."
PULL_FAILED = "Could not pull the pinned PostgreSQL race image."


def docker_result(status, stderr=b"", stdout=b""):
    return subprocess.CompletedProcess(["docker"], status, stdout=stdout, stderr=stderr)


def local_image(image_id=CONFIG, *, os="linux", architecture="amd64", repo_digests=None):
    if repo_digests is None:
        repo_digests = [ECR_IMAGE]
    return docker_result(0, stdout=json.dumps([image_id, os, architecture, repo_digests]).encode())


def docker_call(*args, timeout, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL):
    return call(
        ["docker", "--host", "unix:///var/run/docker.sock", "image", *args],
        stdin=subprocess.DEVNULL,
        stdout=stdout,
        stderr=stderr,
        timeout=timeout,
        check=False,
    )


def pull(source, timeout=90):
    return docker_call(
        "pull", "--platform", "linux/amd64", source, timeout=timeout, stderr=subprocess.PIPE
    )


INSPECT = docker_call(
    "inspect",
    "--format",
    "[{{json .Id}},{{json .Os}},{{json .Architecture}},{{json .RepoDigests}}]",
    IMAGE,
    timeout=10,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
)
TAG_ECR = docker_call("tag", ECR_IMAGE, IMAGE, timeout=10)
TAG_HUB = docker_call("tag", HUB_IMAGE, IMAGE, timeout=10)
NO_IMAGE = docker_result(1, MISSING)
SUCCESS = docker_result(0)


class PrepareRaceImageTests(unittest.TestCase):
    def check_scenario(self, results, commands, waits, message=None, *, durations=None, extra_jitter=0):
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
            self.assertEqual(jitter.call_args_list, [call(0, 3)] * (len(waits) + extra_jitter))

    def test_reuses_an_exact_local_image_in_either_docker_store(self):
        ecr_index = [f"{ECR_REPOSITORY}@{INDEX}"]
        for metadata in (
            local_image(),
            local_image(MANIFEST),
            local_image(repo_digests=ecr_index),
            local_image(INDEX, repo_digests=ecr_index),
            local_image(repo_digests=[HUB_LOCAL_IMAGE]),
        ):
            with self.subTest(metadata=metadata.stdout):
                self.check_scenario([metadata], [INSPECT], [])

    def test_rejects_a_stale_local_tag_without_pulling_or_retagging(self):
        unknown = "sha256:" + "0" * 64
        cases = (
            local_image(image_id=unknown),
            local_image(repo_digests=[f"{ECR_REPOSITORY}@{unknown}"]),
            local_image(repo_digests=[f"unaffiliated.invalid/postgres@{MANIFEST}"]),
            local_image(repo_digests=[]),
            local_image(repo_digests=[None]),
            local_image(architecture="arm64"),
            local_image(os="windows"),
            docker_result(0, stdout=b"malformed metadata"),
        )
        for metadata in cases:
            with self.subTest(metadata=metadata.stdout):
                self.check_scenario([metadata], [INSPECT], [], UNVERIFIED)

    def test_docker_inspection_error_is_not_a_cache_miss(self):
        self.check_scenario(
            [docker_result(1, b"Cannot connect to the Docker daemon")],
            [INSPECT],
            [],
            "Could not inspect the local PostgreSQL race image.",
        )

    def test_pulls_the_qualified_ecr_manifest_and_checks_the_named_reference(self):
        self.check_scenario(
            [NO_IMAGE, SUCCESS, SUCCESS, local_image()],
            [INSPECT, pull(ECR_IMAGE), TAG_ECR, INSPECT],
            [],
        )

    def test_uses_only_the_qualified_hub_digest_after_a_transient_ecr_error(self):
        self.check_scenario(
            [
                NO_IMAGE,
                docker_result(1, RATE_LIMIT),
                SUCCESS,
                SUCCESS,
                local_image(repo_digests=[HUB_LOCAL_IMAGE]),
            ],
            [INSPECT, pull(ECR_IMAGE), pull(HUB_IMAGE), TAG_HUB, INSPECT],
            [7],
        )

    def test_recovers_on_the_last_attempt_within_the_eight_call_budget(self):
        self.check_scenario(
            [
                NO_IMAGE,
                docker_result(1, RATE_LIMIT),
                docker_result(1, b"HTTP status code 429"),
                docker_result(1, UNAVAILABLE),
                docker_result(1, b"502 Bad Gateway"),
                SUCCESS,
                SUCCESS,
                local_image(),
            ],
            [
                INSPECT, pull(ECR_IMAGE), pull(HUB_IMAGE), pull(ECR_IMAGE),
                pull(HUB_IMAGE), pull(ECR_IMAGE), TAG_ECR, INSPECT,
            ],
            [7, 12, 22, 42],
        )

    def test_fails_when_the_shared_attempt_budget_is_exhausted(self):
        self.check_scenario(
            [NO_IMAGE] + [docker_result(1, RATE_LIMIT)] * 5,
            [INSPECT, pull(ECR_IMAGE), pull(HUB_IMAGE), pull(ECR_IMAGE), pull(HUB_IMAGE), pull(ECR_IMAGE)],
            [7, 12, 22, 42],
            "Could not pull the pinned PostgreSQL race image after 5 attempts.",
        )

    def test_stops_when_the_next_wait_would_consume_the_remaining_pull_budget(self):
        self.check_scenario(
            [NO_IMAGE] + [docker_result(1, UNAVAILABLE)] * 3,
            [INSPECT, pull(ECR_IMAGE), pull(HUB_IMAGE), pull(ECR_IMAGE)],
            [7, 12],
            TIMEOUT,
            durations=[10, 90, 90, 90],
            extra_jitter=1,
        )

    def test_reserves_time_to_tag_and_verify_after_a_shortened_pull(self):
        self.check_scenario(
            [NO_IMAGE] + [docker_result(1, UNAVAILABLE)] * 3
            + [SUCCESS, SUCCESS, local_image(MANIFEST, repo_digests=[HUB_LOCAL_IMAGE])],
            [
                INSPECT, pull(ECR_IMAGE), pull(HUB_IMAGE), pull(ECR_IMAGE),
                pull(HUB_IMAGE, 9), TAG_HUB, INSPECT,
            ],
            [7, 12, 22],
            durations=[10, 90, 90, 70, 9, 10, 9],
        )

    def test_fails_if_final_inspection_completes_after_the_total_deadline(self):
        self.check_scenario(
            [NO_IMAGE] + [docker_result(1, UNAVAILABLE)] * 3
            + [SUCCESS, SUCCESS, local_image(MANIFEST, repo_digests=[HUB_LOCAL_IMAGE])],
            [
                INSPECT, pull(ECR_IMAGE), pull(HUB_IMAGE), pull(ECR_IMAGE),
                pull(HUB_IMAGE, 9), TAG_HUB, INSPECT,
            ],
            [7, 12, 22],
            TIMEOUT,
            durations=[10, 90, 90, 70, 9, 10, 11],
        )

    def test_fails_if_the_digest_cannot_be_tagged(self):
        self.check_scenario(
            [NO_IMAGE, SUCCESS, docker_result(1, b"synthetic sensitive detail")],
            [INSPECT, pull(ECR_IMAGE), TAG_ECR],
            [],
            "Could not name the pinned PostgreSQL race image for local use.",
        )

    def test_fails_if_the_named_reference_is_missing_or_mismatched_after_the_pull(self):
        for inspection, message in (
            (NO_IMAGE, "The pinned PostgreSQL race image was unavailable after the pull."),
            (local_image(repo_digests=[f"{ECR_REPOSITORY}@sha256:{'0' * 64}"]), UNVERIFIED),
            (local_image(image_id="sha256:" + "0" * 64), UNVERIFIED),
        ):
            with self.subTest(inspection=inspection, message=message):
                self.check_scenario(
                    [NO_IMAGE, SUCCESS, SUCCESS, inspection],
                    [INSPECT, pull(ECR_IMAGE), TAG_ECR, INSPECT],
                    [],
                    message,
                )

    def test_fails_immediately_on_ecr_permanent_errors_with_a_fixed_diagnostic(self):
        for error in (
            b"denied: synthetic credential detail",
            b"manifest unknown",
            b"manifest unknown: unexpected response 503 Service Unavailable",
        ):
            with self.subTest(error=error):
                self.check_scenario(
                    [NO_IMAGE, docker_result(1, error)],
                    [INSPECT, pull(ECR_IMAGE)],
                    [],
                    PULL_FAILED,
                )

    def test_fails_immediately_on_a_permanent_hub_error(self):
        self.check_scenario(
            [NO_IMAGE, docker_result(1, RATE_LIMIT), docker_result(1, b"403 Forbidden")],
            [INSPECT, pull(ECR_IMAGE), pull(HUB_IMAGE)],
            [7],
            PULL_FAILED,
        )

    def test_fails_closed_on_any_command_timeout(self):
        timed_out = subprocess.TimeoutExpired(["docker"], 10, stderr=b"synthetic registry output")
        cases = (
            ([timed_out], [INSPECT]),
            ([NO_IMAGE, timed_out], [INSPECT, pull(ECR_IMAGE)]),
            ([NO_IMAGE, SUCCESS, timed_out], [INSPECT, pull(ECR_IMAGE), TAG_ECR]),
            ([NO_IMAGE, SUCCESS, SUCCESS, timed_out], [INSPECT, pull(ECR_IMAGE), TAG_ECR, INSPECT]),
        )
        for results, commands in cases:
            with self.subTest(commands=commands):
                self.check_scenario(results, commands, [], TIMEOUT)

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


class VerifySigningInvitationBudgetTests(unittest.TestCase):
    def test_workspace_runs_the_full_invitation_suite_with_its_own_budget(self):
        workflow = Path(__file__).resolve().parents[1] / "workflows" / "verify.yml"
        workspace = re.search(
            r"(?ms)^  workspace:\n(.*?)(?=^  \S|\Z)", workflow.read_text(encoding="utf-8")
        )
        self.assertIsNotNone(workspace, "verify must define the workspace job")
        self.assertRegex(workspace[1], r"(?m)^    timeout-minutes: 35$")
        invitation_step = (
            r"(?m)^      - name: Test invitation lease expiry on a cross-company command rollback\n"
            r"        timeout-minutes: 14\n"
            r"        run: bash scripts/db/agent_run_authority_race\.sh --signing-invitation-claims\n"
            r"(?=      - |\Z)"
        )
        self.assertRegex(workspace[1], invitation_step)
        for changed_budget in (9, 15):
            with self.subTest(changed_budget=changed_budget):
                changed_workspace = workspace[1].replace(
                    "        timeout-minutes: 14\n",
                    f"        timeout-minutes: {changed_budget}\n",
                    1,
                )
                self.assertNotRegex(changed_workspace, invitation_step)


if __name__ == "__main__":
    unittest.main()
