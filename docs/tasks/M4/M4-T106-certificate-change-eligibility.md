# M4-T106 Check a verified owner decision against scoped certificate history

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T106-certificate-change-eligibility |
| Base | milestone/M4 |
| Depends on | T64, T103, T104, T105 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Produce the proposed change or identify an identical receipt for locked revalidation by the control service.

## Scope

Only pure internal helpers and tests under packages/signing/src/activation/ and docs/signing-certificate-changes.md. Keep SQL, native qualification, key handling, control service and issuer integration separate. No executable change or new access.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require verified T104 input and independently validated scoped evidence. Enforce T64 operation and version rules, current selection, exact target, confirmed checkpoint and previously registered leaf keys. Distinguish the checks required before any issuer access from those after staged requalification. For setup, reactivation and replacement require exact deployment-wide reservation of the canonical public key identity through reconciliation. A new operation cannot use a permanently assigned key, including a retired or revoked key. Require a newly qualified candidate for each activation or replacement. Allow reactivation only from a confirmed inactive checkpoint after retirement or reconciled active revocation. Require authenticated incident resolution before proceeding after revocation. Check exact protected bundle, leaf, certificate set, pin, runtime, policy, report, lifetime and profile commitments from the trusted qualification path. Use T105 with the required time evidence. Refuse stale, ambiguous or divergent evidence.
- [ ] Compute only a bounded proposed transition, an authenticated identical prior receipt or a fixed failure. A retry of a previously committed decision must never reactivate its certificate or advance state. Bind the exact predecessor and successor and preserve inactive history on retirement, replacement and revocation. Document how independent custody, live verification, concurrency, durable receipts and atomic acceptance are enforced by later integration.
- [ ] Exercise setup, replacement, retirement, reactivation after retirement and after active revocation with and without incident resolution, revocation of active and inactive targets, exact historical replay, ID conflicts, changed qualification, reused key, mismatched reservation, lost confirmation with an independently armed commit and a stale primary, uncertain checkpoint, crossed scope, stale generation, expired or revoked material and time boundaries. Assert no mutating behavior, credential exposure or output that independently authorizes a seal.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check activation and rotation outcomes before implementing the durable compare and update.

- todo — Require the independent key reservation through reconciliation and reject indeterminate outcomes.

- todo — Apply ADR 0070 to reactivation after retirement and reconciled revocation. Require a new candidate and key reservation.

- in_progress — Apply T103–T105 to scoped certificate history and verified decisions. Keep transition proposals inert.

- in_review — PR #515 at 92f0f82. Hosted run 52239910028 passed. Independent review assigned. Both CMS jobs passed in run 52239910046. Proposal and receipt checks only, no issuer authority.

- changes_requested — Round 1 on PR #515. Reject incoherent checkpoints, overlapping identities, contradictory receipt transitions and inconsistent time between exchanges.

- changes_requested — Fix 1 assigned at 92f0f82. Fix 1 at 92f0f82. Check history and replay transitions against the decision, reconcile clock evidence across stages and add regression tests for all four findings.

- changes_requested — Fix 1 in progress. At 99bb8e6, checkpoint markers matched enumerated histories through generation 9, but an already revoked inactive version could be presented again after replacement. Sent the executor the v1, v2, revoke v1, v4 regression for finding 2.

- changes_requested — Fix 1 continues on PR #515. At 434351a the new markers reject reuse after replacement. Enumeration found an impossible generation 5 checkpoint after retirement that identifies a second revocation of the only earlier certificate. Requested a bounded history comparison before round 2.

- in_review — PR #515 at 4bafb20. Hosted run 52249061633 passed. Independent review assigned. Round 2. Test comparison covers all checkpoint markers and available targets through generation 8.

- in_review — Round 2 interrupted by an automated safety check before a verdict. The reviewer started workspace rerun 161583892297. Continue with the published diff and existing CI only. No approval or merge.

- changes_requested — Round 2 on PR #515. Review completed on the published diff and existing rerun. Verify the actual ancestry of historical receipts and bind the exact owner decision in each history record.

- changes_requested — Fix 2 assigned at 4bafb20. Require exact receipt ancestry to the confirmed tip and bind the verified decision digest to the transition. Preserve bounded work and test both findings.

- in_review — PR #515 at f7ffa33. Hosted run 52255702683 passed. Independent review assigned. Round 3. Linked history checks through the exact confirmed checkpoint, including bounded continuation and signed decision digest.

- in_review — APPROVE. Hosted run 52255702683 passed. Round 3 approved. Rechecked GitHub mergeability and zero base overlap. Exact history links and owner decision digest are required for replay. No issuer activation.

- done — PR #515 squash-merged at 06cf646. Round 3 approved. Rechecked GitHub mergeability and zero base overlap. Exact history links and owner decision digest are required for replay. No issuer activation.
