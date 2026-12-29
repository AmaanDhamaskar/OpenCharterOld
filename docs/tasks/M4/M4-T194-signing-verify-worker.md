# M4-T194 Compare a guest code and release the exact confirmed result

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T194-signing-verify-worker |
| Base | milestone/M4 |
| Depends on | T13, T35, T36, T42, T88, T110, T112, T113, T120, T155, T166, T189, T190 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Implement the credential worker behind T190 for a single admitted initial signer or viewer verification slot. Exercise the actual proof, comparison and session helpers against a closed synthetic database adapter.

## Scope

Private Node TypeScript and synthetic tests under packages/signing/src/guest-verification/ and docs/signing-verify-worker.md. Preserve the T190 broker interface. Keep the trusted database and current-authority checks behind narrow private adapter operations. No SQL, deployment, public exports, network, SMTP, browser changes or access grants.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Admit only the T166 verification handoff for the configured origin and company with an eligible current T155 binding, exact pending cookie, tab and command. Pin a fresh worker operation UUID. Require separately committed exclusive admission for that generation with retained-source retirement, a fresh locked prepare and T42 eligibility. Check independent live scope, assignment, sign or view purpose, null attempt, key generations, issuance, challenge and proof projection before comparison. Use the original T190 transaction and deadline callbacks. Check the exact backend, login, top-level transaction ID and single-use continuation. No code, presented authenticator or browser secrets in the database interface.
- [ ] Run T110 once. Only a completed unequal result permits metered denial. Only equality permits T13 session creation and T189 preparation. Preserve the independent session deadline. Finish at most once on the prepared transaction. A permitted retry after denial requires a fresh T155 rotation with remaining eligibility. Check the matching T112 receipt, actual T113 commit and independently observed committed projection before T190 confirmation. Match every verifier of the returned bundle and the session bearer, ID and expiry or the exact rotated challenge and generation. Never confirm on recovery, lost correlation, exhaustion, cancellation or expiry. Discard held secrets on every terminal path.
- [ ] Drive the real T190 response through this worker with synthetic sign and view fixtures. Check success, unequal and rejected comparisons, exhausted budgets, crossed projections and credentials, stale or duplicate slots, transaction and receipt mismatches, lost commit and deadline crossings. Prove no second comparison, failure charge or cookie on uncertainty. Document adapter obligations and remaining isolated PostgreSQL and T88 qualification.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect T190 to the actual T110 comparison and T189 worker custody.

- in_progress — Integrate T110 comparison and T189 proof custody with the T190 broker under a closed database adapter.

- in_review — PR #586 at bcee1b2. Hosted run 52605240106 passed. Independent review assigned. Check one comparison per admission and release only against the confirmed original receipt and projection.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #586. Denial responses can be lost on long-lived challenges and when earlier failures age out.

- changes_requested — Fix 1 assigned at bcee1b2. Separate T190 reply custody from T155 rotation and check the exact T112 charge independently of the rolling T42 count.

- in_review — PR #586 at 27073a3. Hosted run 52613384147 passed. Independent review assigned. Round 2 checks retry custody and rolling failure limits at finish and observation.

- in_review — APPROVE. Round 2 on PR #586. Round 2 approved. Exact original receipt, independent 30-second response window and rolling T42 eligibility. T199 will exercise the PostgreSQL exchange.

- done — PR #586 squash-merged at 201192b. Round 2 approved. Exact original receipt, independent 30-second response window and rolling T42 eligibility. T199 will exercise the PostgreSQL exchange.
