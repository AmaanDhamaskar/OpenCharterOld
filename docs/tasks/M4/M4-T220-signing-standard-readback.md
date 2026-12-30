# M4-T220 Verify the frozen standard candidate before any issuance

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T220-signing-standard-readback |
| Base | milestone/M4 |
| Depends on | T40, T54, T86, T202, T203, T218, T219 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Check the exact candidate, placement and every rendered pixel against the independent approved set before a private job can stage that slot.

## Scope

Internal TypeScript and synthetic tests in packages/signing/src/pdf/ and docs/signing-marks.md. Preserve browser compatibility of shared modules, single-signer preview behavior, Spleen notice obligations and sealed isolation. No new dependencies, public exports, deployment, grants, persistent data, signing authority, certificate use or release.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Apply the actual T202 closed reader to the exact T219 bytes including the canonical T54 reservation, reachable object graph, coverage and all drawn pages. Derive an independent T218 projection from a fresh owned job over the same authenticated background, review, approved submissions and receipt set. No trust in writer claims or preview results.
- [ ] Use T203 to check the complete marked and unmarked render pair for each page of the slot. Require the same approved runtime, job identity and settings. Bind exact checked slot and immutable candidate to coverage. Keep evidence private and revocable. Document cumulative budgets, whole-set staging, actual renderer deployment and remaining gates.
- [ ] Use real serialized two-director synthetic candidates and independent observations. Deny a changed or missing second mark or submission, switched consent or assignment, crossed slot, substituted background, unexpected structure, changed reservation or coverage, late pixel mismatch, runtime change, exhausted budget and cancellation. No partial result or sensitive diagnostic.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Extend checked readback and pixel comparison to the complete frozen standard slot.

- in_progress — Check the frozen T219 candidate against independently derived T218 approvals and T203 pixel observations.

- in_review — PR #611 at abebf57. Hosted run 52734770875 passed. Independent review assigned. Check approval binding, exact page and token evidence, revocation and overlapping native memory use.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #611. The readback budget is checked after opening submissions. The changed-value test fails before checking the full approval binding.

- changes_requested — Fix 1 assigned at abebf57. Reserve authentication memory before opening protected submissions and exercise a valid changed submission in another slot.

- in_review — PR #611 at 03f6d78. Hosted run 52741356114 passed. Independent review assigned. Recheck the authentication allowance and valid changed submission under the original receipt.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #611. The supplied draft can exceed the reviewed field count before parsing. The low-budget test stops at the outer check.

- changes_requested — Fix 2 assigned at 03f6d78. Bound each draft before T17 parsing and test the exact approval memory deficit separately from the outer check.

- in_review — PR #611 at bb38400. Hosted run 52748207615 passed. Independent review assigned. Check supplied entry counts before T17 and the one-byte approval deficit. Equity browser query passed on retry.

- in_review — APPROVE. Round 3 on PR #611. Round 3 approved. Independent slot readback, authenticated values, complete pixel checks and preflight memory regressions passed.

- done — PR #611 squash-merged at 85bfb33. Round 3 approved. Independent slot readback, authenticated values, complete pixel checks and preflight memory regressions passed.
