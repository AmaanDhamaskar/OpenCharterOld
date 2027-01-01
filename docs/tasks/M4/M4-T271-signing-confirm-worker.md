# M4-T271 Confirm one deliberately presented standard draft through the signature transaction

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T271-signing-confirm-worker |
| Base | milestone/M4 |
| Depends on | T113, T120, T231, T234, T238, T239, T245, T248, T249, T250, T255, T267, T269, T270 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7 |
| Security-sensitive | yes |

## Goal

Accept a distinct human confirmation on the live displayed draft and acknowledge only its committed T249 signature.

## Scope

Private guest-verification and guest-proofs modules and tests under packages/signing/src/, plus docs/signing-standard-receipts.md. Reuse existing protected contracts. No SQL, browser changes, approval closure, certificate operation, publication or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume the genuine same-origin T248 confirm-draft command once against the active T255 issuance and original T269 checked lease. Require current T270 presentation at the separate human action, exact T234 consent, T231 eligibility and assigned T241 accesses. Reject early confirmation permanently. Recheck the display and every deadline before protected use.
- [ ] Use T245 to protect only these fields and matching address evidence. Bind the T249 transaction and T113 guards to the exact original request, physical connection, roles and operation. Match independent current receipt, journal and consumed issuance before replying. Return only a bounded private acknowledgement on the initiating exchange. Preserve recovery without replay or reuse.
- [ ] Test the full worker flow with real helpers and explicit synthetic adapter observations. Cover early and duplicate requests, changed draft or contact, lost confirmation, wrong transaction, stale authorization, rollback, cancellation and expiry. Verify no other approval or signature effect.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Join explicit signature confirmation to the existing private receipt transaction.

- in_progress — Connect the original T269 lease and current T270 presentation to the distinct human confirmation and T249 transaction. Verify the committed receipt before acknowledgement.

- in_review — PR #671 at 07a759e. Hosted run 53184991490 passed. Independent review assigned. Check the separate live confirmation, presentation expiry and committed signature readback.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #671. Deadline tightening after binding could permit a late commit. Stale view consumes an otherwise active handoff.

- changes_requested — Fix 1 assigned at 07a759e. Require deadline agreement at dispatch and commit. Validate the view before consumption and retire on post-consumption failure. Prove stale-view recovery and rollback on tightening.

- in_review — PR #671 at 0572a06. Hosted run 53191638751 passed. Independent review assigned. Round 2 checks tighter deadlines at both dispatches and recovery after a stale view.

- in_review — APPROVE. Round 2 on PR #671. Round 2 approved. Both dispatches enforce the bound deadline. Stale views preserve a fresh action before handoff and retire afterwards. Independent run 164729021339 passed. Packaged browser and transport qualification remain.

- done — PR #671 squash-merged at 6296bb0. Round 2 approved. Both dispatches enforce the bound deadline. Stale views preserve a fresh action before handoff and retire afterwards. Independent run 164729021339 passed. Packaged browser and transport qualification remain.
