# M4-T72 Allow the PostgreSQL registry time to recover between checks

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T72-race-image-retries |
| Base | milestone/M4 |
| Depends on | T33, T45 |
| Requirements | SIG-2, SIG-7 |
| Security-sensitive | yes |

## Goal

Keep the required signing concurrency checks running when the hosted registry briefly returns a rate limit or server error.

## Scope

Only .github/ci/prepare_race_image.py, .github/ci/test_prepare_race_image.py and related database test documentation. Retain every gate, existing Docker socket and exact image. No workflow edits, new credentials, alternative registries, image changes, service configuration, logging of Docker output or live systems.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Improve the existing transient-error recovery within the six-minute step limit. Use a monotonic total deadline with headroom for post-pull inspection and process cleanup, bounded exponential waits and modest jitter so simultaneous runners spread out. Allow recovery from more than three short-lived registry errors. Bound individual calls as well as the total number of attempts. Never report success without local availability.
- [ ] Retry only the existing clearly transient classified failures. Preserve immediate fixed failure on permanent errors, missing executables, unsuccessful verification and command timeouts. Keep sensitive diagnostics suppressed. Test the real preparation helper under mocked time and Docker, including transient recovery after at least three errors, deadline and attempt exhaustion, exact local cache reuse and permanent denials.
- [ ] Run the existing workflow through all concurrency tests. Document the timing limits and remaining transient retry procedure. Do not weaken a check or change which PRs run it.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — PR #456 needed three workspace runs after temporary image pull failures. Retain the same verification and give the registry more time to recover.

- in_progress — Keep every existing gate. Bound the transient registry retry schedule within the existing workflow timeout and exercise it with deterministic mocks.

- in_review — PR #457 at 9142df2. Hosted run 52075985641 passed. Independent review assigned. Check the deadline, transient-only bounded backoff, exact pinned image inspection and all workflow gates.

- in_review — APPROVE. Hosted run 52075985641 passed. Round 1 approved. Bounded backoff and local inspection passed both image checks and all 13 concurrency suites on retry. T80 tracks registry load.

- done — PR #457 squash-merged at 949cc6b. Round 1 approved. Bounded backoff and local inspection passed both image checks and all 13 concurrency suites on retry. T80 tracks registry load.
