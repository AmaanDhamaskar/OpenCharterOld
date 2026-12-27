# M4-T93 Verify the PostgreSQL race image by content on hosted runners

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T93-postgres-image-identity |
| Base | milestone/M4 |
| Depends on | T72, T80 |
| Requirements | SIG-2, SIG-7 |
| Security-sensitive | yes |

## Goal

Keep the required concurrency gates repeatable across transient registry failures without changing the actual PostgreSQL build. Both T41 review reruns needed another attempt and T78 workspace job 161145685954 exhausted all six registry retries.

## Scope

Only .github/ci/prepare_race_image.py, .github/ci/test_prepare_race_image.py, README.md and proposed decision 0064. If required, use a temporary read-only task-branch workflow for checking official public Supabase release metadata and image identity, and remove it before review. No credentials, uploads, cache publication, Docker daemon configuration, production code, runner changes or changes to the actual tests.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify the current Linux amd64 identity for the exact T72 build from Supabase’s official public ECR repository. Pin that immutable content for the hosted checks, verifying local cache hits and pulls before use. Keep the existing image reference for all downstream commands. Document upstream provenance, immutable digest selection, existing licence and planned update procedure.
- [ ] Determine whether Supabase publishes the identical immutable release in its own official Docker Hub namespace. Only if official upstream evidence and independent digest and platform checks establish identical content, permit a fixed digest-only fallback after classified transient public ECR failures. Never use an unverified tag, unaffiliated source or different build. If unavailable, record why and keep the verified ECR path. Fail closed on unexpected or stale local identity, mismatches and permanent errors.
- [ ] Stay inside the existing T72 deadline, call and retry budgets. Keep all diagnostics fixed, verify final availability and identity, preserve T80 queues and do not modify any other image. Test exact cache hit and mismatch, successful and failed recovery, deadline exhaustion, permanent errors, unexpected digests and final local recheck. Run the full hosted workspace including all concurrency suites.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify the exact current PostgreSQL image and investigate identical official sources for transient recovery.

- in_progress — T78 had three image-pull failures before passing on attempt 5. Verify the exact current content and qualify only identical official sources.

- in_progress — T78 had three image-pull failures before passing on attempt 5. Verify only identical official sources.

- in_review — PR #475 at 97afc20. Hosted run 52120401997 passed. Independent review assigned. Check provenance run 52119638236, local identity checks and the bounded identical-manifest fallback.

- in_review — APPROVE. Hosted run 52120401997 passed. Round 1 approved. Both official registries agree on the image identity. Pinned pulls, bounded fallback and 13 concurrency suites passed.

- done — PR #475 squash-merged at f291678. Round 1 approved. Both official registries agree on the image identity. Pinned pulls, bounded fallback and 13 concurrency suites passed.
