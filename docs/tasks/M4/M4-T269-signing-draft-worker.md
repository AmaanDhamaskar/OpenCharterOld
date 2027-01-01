# M4-T269 Bind the submitted standard draft to one checked preview and confirmation proof

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T269-signing-draft-worker |
| Base | milestone/M4 |
| Depends on | T17, T88, T113, T120, T231, T234, T238, T241, T248, T255, T267 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7 |
| Security-sensitive | yes |

## Goal

Connect a deliberate submit-draft request to the live T238 preview and T255 confirmation rotation. Hold the checked set for the initiating tab only.

## Scope

Private worker and proof modules in packages/signing/src/guest-verification/ and guest-proofs/, directly related tests and docs/signing-draft-requests.md. Reuse the T267 issuer. No SQL, public API, shell, signature effect or deployment.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume the genuine T248 submit-draft once. Check independent current authority, T231 and T234, exact T255 predecessor and T241 assigned access. Bind its T17 values and fresh version to the live T238 whole-set lease for this request. Enforce the two distinct single-use clearance releases for each checked slot. Prevent ungranted documents, private identifiers and raw draft values from entering any public response.
- [ ] Run rendering outside authority locks. Use T248 prepareNext and exact T255 rotation with original T113 confirmation and fresh independent readback. Bind all page digests, both clearance receipts, session, review, deadline, request and operation to the live lease. Offer a one-use private handoff for authenticated display and a separately verified confirmation only. Define a bounded display projection and its lifetime. Preserve T120 custody and retire the slot and retained resources on loss, editing, cancellation or expiry.
- [ ] Test the full successful rotation with real T238 checked facts, synthetic adapter and renderer observations, plus duplicate, crossed job, substituted field or page, stale scope, failed readback, expiry, lost commit and interruption. Document the adapter guarantees still needed.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect T267 to checked rendering and confirmation proof custody.

- in_progress — Bind an admitted standard draft to the exact checked preview and committed confirmation proof on the original exchange.

- in_review — PR #661 at de0e72a. Hosted run 53141881939 passed. Independent review assigned. Review assigned T241 access, the checked draft lease and handoff through proof rotation and confirmation.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #661. The response needs a final lease check. Authority loss and early clearance expiry must retire pending access.

- changes_requested — Fix 1 assigned at de0e72a. Guard proof enqueue, release custody on denied confirmation reads and check all monotonic clearance deadlines at each use.

- in_review — PR #661 at 181f0ef. Hosted run 53149639835 passed. Independent review assigned. Check all three regressions, the monotonic deadline and exact slot retirement on authority loss.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #661. The durable T189 tab verifier and the database deadline need exact retirement checks.

- changes_requested — Fix 2 assigned at 181f0ef. Retire on changed durable proof. Keep committed identity verification separate from the T255 deadline under clock rollback.

- in_review — PR #661 at b101fad. Hosted run 53155256932 passed. Independent review assigned. Verify durable T189 comparison and retirement using PostgreSQL time after clock rollback.

- in_review — APPROVE. Round 3 on PR #661. Round 3 approved. Verified proof custody, durable tab, clearance expiry, rollback and T250 hook in the combined fixture. Production adapters require qualification.

- done — PR #661 squash-merged at 5fc4bf8. Round 3 approved. Verified proof custody, durable tab, clearance expiry, rollback and T250 hook in the combined fixture. Production adapters require qualification.
