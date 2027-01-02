# M4-T280 Issue a single initial invitation from a live private worker claim

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T280-signing-invitation-issuer |
| Base | milestone/M4 |
| Depends on | T13, T34, T79, T87, T88, T95, T98, T113, T117, T118, T124, T129, T141, T142, T231, T250 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Start the private T98 delivery flow at a committed T124 intent. Keep a new invitation in volatile custody of its original worker only through the T142 issuance and subsequent dispatch window.

## Scope

Private TypeScript and tests under packages/signing/src/delivery/ and docs/signing-invitation-worker.md. Use narrow checked transaction adapters. No database changes, public exports, final confirmation deliveries, replacements, user data, mailbox opening, network calls or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep incoming cancellation and private disposal authoritative. On the private adapter side, contain synchronous throws and rejected promises per listener without process-wide handlers or patches. Ensure remaining callbacks still run and stalled work settles. Test both failure modes across a later event loop turn and preserve previous safety properties on the revised interface.

- [ ] Own cancellation privately for issuance, retained custody and dispatch. Clear the exact owner and settle pending work before notifying any adapter. Notification faults must preserve fixed outcomes. Cover shadowed signal properties and failed dispatch using the existing signing cancellation tests as a reference, including stalled work and repeated cleanup. Preserve all earlier deadline and single-use checks.

- [ ] Require an authenticated operation reference and independently resolved T95 decision for the exact T124 signer or viewer. Match the T129 claim and T141 current eligibility under the T88 workload, T87 and T113 physical transaction controls. Require current review, source, document grants, mailbox and applicable director checks, live deployment and T231 stage at both claim and issuance. Pin command, intent, tenant, assignment, worker and latest fence across both commits.
- [ ] Use the real T13 invitation generator outside locks with a bounded lifetime. Supply only the exact T142 verifier and required issuance coordinates to the locked write. Verify the resulting T118 issuance, closure, custody and audit against the original dispatch deadline, lease and credential before retaining a single-use private owner for T147. Check trusted database and monotonic deadlines across awaits. Never yield bearer material to the caller. Clear on cancellation, expiry and failure. Stop on ambiguous outcomes unless independently recovered under fresh current authority for that same original worker.
- [ ] Use synthetic checked adapter fixtures for signer and viewer. Cover concurrent calls, crossed receipts, stage or contact change, altered grant, wrong principal, rollback, delayed commit, custody loss and repeated consumption. Check lifetime, no effect on denial and no material in results or errors. Document facts requiring the authoritative adapter.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect the T129 preparation claim to committed T142 issuance before any dispatch.

- in_progress — Implement T129 through T142 under the original authorized worker. Retain one private invitation for dispatch.

- in_review — PR #677 at 3c2b904. Hosted run 53227005665 passed. Independent review assigned. Review the locked authority rechecks, receipt binding, single-use custody and cancellation through dispatch.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #677. A synchronous abort listener can run before handoff. Claim writes and commits must respect the credential deadline.

- changes_requested — Fix 1 assigned at 3c2b904. Check both eligibility cutoffs before writes and commits. Keep the live slot reserved through synchronous handoff and notify listeners only on cleanup. Test both findings.

- in_review — PR #677 at f8c8db7. Hosted run 53233096681 passed. Independent review assigned. Round 2 checks credential cutoff through commit and synchronous abort notification after single-use handoff.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #677. Ordinary abort listeners can leave pending work and custody in memory after cancellation. Both previous findings resolved.

- changes_requested — Fix 2 assigned at f8c8db7. Clear custody and remove the exact owner directly during disposal. Guarantee cancellation of pending work independently of listener propagation and cover both cases.

- in_review — PR #677 at 6129967. Hosted run 53240194316 passed. Independent review assigned. Round 3 covers direct removal of the original owner and cancellation-safe pending work.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #677. Exposed signal state still controls custody disposal and the pending-work race.

- changes_requested — Rewrite assigned at 6129967 on PR #677. Separate authoritative cancellation and waiter settlement from adapter notifications. I checked invitation-window.ts and invitation-issuer.ts against the existing signing cancellation tests. The disposal guard trusts a property on the exposed signal and pending work still relies on its event. Either can fail independently of the worker deadline, so merging would leave credentials resident or let a private error escape. Require fresh independent approval before merge.

- in_review — PR #677 at 44b64c5. Hosted run 53246653913 passed. Independent review assigned. Round 4 reviews private cancellation, pending work and cleanup under notification faults.

- changes_requested — REQUEST_CHANGES. Round 4 on PR #677. Node reports ordinary listener errors outside the controller call. Private cancellation and earlier fixes passed.

- changes_requested — Rewrite assigned at 44b64c5 on PR #677. Replace the private adapters’ raw AbortSignal notification with a bounded cancellation subscription that contains listener errors. I rechecked notifyAbort and the adapter contract. The catch around abort cannot catch Node’s deferred reporting of listener errors. This private contract has no live dependents yet, so changing notification registration here can contain those failures without changing any platform globals. Require fresh independent approval before merge.

- in_review — PR #677 at b80112e. Hosted run 53252478045 passed. Independent review assigned. Round 5 checks bounded private subscriptions and independent failure containment.

- in_review — APPROVE. Round 5 on PR #677. Round 5 approved. Exact worker claim and issue with bounded private cancellation and one-use dispatch. Qualify authoritative adapters before activation.

- done — PR #677 squash-merged at 6ad41fb. Round 5 approved. Exact worker claim and issue with bounded private cancellation and one-use dispatch. Qualify authoritative adapters before activation.
