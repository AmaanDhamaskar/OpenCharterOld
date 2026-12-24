# M3-T87 Bound retries for the isolated PostgreSQL race image

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T87-race-image-retry |
| Base | milestone/M3 |
| Depends on | T67, T76 |
| Requirements | AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Keep mandatory hosted race tests reliable when the public registry rate-limits the first request for the pinned Supabase PostgreSQL image.

## Scope

The image preparation steps in .github/workflows/verify.yml and a small tested helper in .github/ci with directly related documentation. No changes to product code, database or harness assertions, runner permissions, pinned versions or registries.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Reuse the existing exact image when present. For a missing image, use bounded attempts and backoff on transient registry failures such as rate limits. Check local availability of the exact image after success. Fail closed on timeout, persistent failure or missing image. Keep credentials and registry responses out of diagnostics. Keep the existing race suite time budgets separate from setup.
- [ ] Use isolated mock tests to cover a local hit, rate limit followed by success, exhausted retries, missing image after a reported success and a permanent failure. Run those tests in hosted checks and demonstrate that the entire real workspace suite including all six current concurrency checks still runs. Keep the same pins and checks. No credentials, external cache or alternative registry.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The image pull in the inbox step has interrupted hosted runs including T81 job 159308553854. Only retry transient setup failures, never a failed race assertion.

- in_progress — Retry only transient setup failures for the pinned image. Keep all six race checks mandatory with their own time limits.

- in_review — PR #307 at 0efb7cf. Hosted run 51557895101 passed. Independent review assigned. Check timeout and retry classification, image pin and all six race suites.

- in_review — APPROVE. Hosted run 51557895101 passed. Round 1 approved. Bounded transient pulls for the pinned PostgreSQL image. Seven mocked cases and all six real concurrency checks passed.

- done — PR #307 squash-merged at 312bd66. Round 1 approved. Bounded transient pulls for the pinned PostgreSQL image. Seven mocked cases and all six real concurrency checks passed.
