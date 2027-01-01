# M4-T250 Admit the next ordered signer only after predecessor signatures commit

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T250-signing-serial-progression |
| Base | milestone/M4 |
| Depends on | T95, T124, T129, T141, T142, T147, T163, T197, T206, T231, T234, T249 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Carry the committed signature prefix into every use of the current invitation eligibility check and exercise the next signer's real guest journey.

## Scope

One additive migration 20261201005790 under supabase/migrations/, isolated tests under supabase/tests/, scripts/db/ and related packages/signing/src/guest-verification/ and guest-redemption/ test fixtures, and docs/signing-invitation-claims.md. No production activation, public grants, real data, external calls, immediate approval closure, candidate issuance, ledger write or privilege expansion.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Extend T141 through a forward migration. Check the entire contiguous committed predecessor prefix against the locked selected review, exact T249 signatures, earlier T234 consent, T10 evidence links, authoritative assignments and T116 routing. Reject stale, partial, superseded or uncommitted state and isolated journal entries without receipts. Keep the T51 lock order, T77 and T95 approval, T56 director eligibility, source checks, expiry, account and lease checks intact. Require fresh T231 worker verification. Preserve parallel and secure-send behavior.
- [ ] Prove a real first signer can consent and sign before the next one obtains an invitation. Under contention show rollback leaves the later recipient ineligible, while committed signatures permit only the next outstanding signer. Carry the second synthetic signer through the invitation, code, verified notice, consent and signature. Verify one exact T231 complete prefix, no stale credentials or duplicate effects, and unchanged viewer and parallel cases.
- [ ] Keep invitation preparation and delivery under their separate checks. Document subsequent release, revocation and completion checks and retained receipt access.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Advance serial routing from committed individual signatures, never from consent alone.

- in_progress — Check the exact committed predecessor prefix before inviting the next serial signer and carry both signers through confirmed signatures.

- in_progress — The same executor resumed PR #656 after a usage interruption. Run 53003076377 failed at the invitation suite. Testing the per-flow and per-challenge assertions at 4a147aa.

- in_review — PR #656 at 1f2bdde. Hosted run 53117232196 passed. Independent review assigned. Check ordered admission, the transaction-local worker result and receipt recovery.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #656. Writable settings do not establish independent verification. Session use and the rollback race need fresh verified prefixes.

- changes_requested — Fix 1 assigned at 1f2bdde. Bind protected T231 evidence to each effect including T206, preserve T249 terminal rechecks and exercise the same qualified path after rollback and commit.

- in_review — PR #656 at 286237c. Hosted run 53124943218 passed. Independent review assigned. Check protected T231 evidence, verified sessions and the race. Automatic approval rejected an extra T240 fixture refinement without giving a substantive reason. It was not applied.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #656. Fixed SQL does not cover changing effect parameters, the origin bound is too small and the claimant role needs isolation.

- changes_requested — Fix 2 assigned at 286237c. Bind validated parameters to each effect, preserve supported origins and repeat both lock waits with a separate execute-only claimant.

- in_review — PR #656 at 54ffd24. Hosted run 53138804712 passed. Independent review assigned. The CI checkout at 52686c1 includes #659. Verified disjoint edits to both shared fixtures. Review bound parameters, long origins and execute-only races.

- in_review — APPROVE. Round 3 on PR #656. Round 3 approved. Bound parameters, protected T231 proofs, long origin and both execute-only lock waits passed. Verified both signer receipts and earlier recovery.

- done — PR #656 squash-merged at 6934634. Round 3 approved. Bound parameters, protected T231 proofs, long origin and both execute-only lock waits passed. Verified both signer receipts and earlier recovery.
