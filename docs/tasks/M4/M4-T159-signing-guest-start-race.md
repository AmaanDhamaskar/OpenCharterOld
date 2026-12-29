# M4-T159 Verify concurrent guest starts at the company limits

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T159-signing-guest-start-race |
| Base | milestone/M4 |
| Depends on | T88, T93, T120, T137, T155, T156 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Prove that T155 worker-generated starts fit T156 and keep each tab’s proof state isolated under real PostgreSQL contention. The SQL-only race tests moved into T156 after its first review.

## Scope

Extend T156's network-free isolated race harness in scripts/db/, synthetic helper tests under packages/signing/src/guest-proofs/ if needed and docs/signing-guest-start.md. Use the actual T155 worker with per-run synthetic secrets and disposable PostgreSQL. No new application code, listener, credentials at rest, deployment grants or migrations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Extend the T156 race with synthetic T155 issueStart projections and read the exact locked durable state back into the T155 worker. Exercise signer and viewer families, independent companies, multiple tabs, an admission at the final slot and retirement under contention. Reuse T156's deterministic session coordination and preserve the SQL-only checks.
- [ ] Prove a matching tab can verify the correct start operations against the database record after commit. Deny a crossed flow, swapped verifier, stale key generation, expiry or a losing submission with no persisted row. Assert complete fixed issuance and configuration errors per the T155 review. Use a bounded private channel without secret command-line arguments, logs or persisted bearer values.
- [ ] Run on the existing isolated hosted checks with fixed time and resource bounds. Document the remaining worker role, direct driver, proof rotation, redemption and deployment gates. Avoid a new production credential path.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Race creation and retirement on isolated PostgreSQL before guest integration.

- todo — Use real T155 worker proofs with T156 contention tests. The SQL-only race moved into T156 round 2.

- in_progress — Exercise real synthetic worker-generated tab proofs through T156 under isolated PostgreSQL contention.

- in_review — PR #568 at daa04da. Hosted run 52479729703 passed. Independent review assigned. Review real worker proofs and bounded pipes in the isolated T156 fixture. CMS 52479729441 passed.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #568. Initialize the proof helper PID before installing shared cleanup.

- changes_requested — Fix 1 assigned at daa04da. Ensure cleanup can only target the proof helper created by this runner. Verify the normal and failure paths.

- in_review — PR #568 at e1a30d7. Hosted run 52485608731 passed. Independent review assigned. Round 2 checks cleanup and both race paths. CMS 52485608683 passed.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #568. Avoid signaling a saved PID after a failed wait. Exercise the cleanup trap after helper launch.

- changes_requested — Fix 2 assigned at e1a30d7. Use pipe closure and bounded wait on owned helper in success and failure paths. Add controlled post-launch teardown coverage.

- in_review — PR #568 at 2394c6b. Hosted run 52492124306 passed. Independent review assigned. Round 3 covers owned pipes and bounded helper cleanup. Both controlled teardown probes and CMS 52492124314 passed.

- in_review — APPROVE. Round 3 on PR #568. Round 3 approved. Locked reads, company limits and both cleanup probes passed with T155 worker proofs.

- done — PR #568 squash-merged at 3d5449a. Round 3 approved. Locked reads, company limits and both cleanup probes passed with T155 worker proofs.
