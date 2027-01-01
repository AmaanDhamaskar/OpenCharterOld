# M4-T270 Bind a browser display job to the checked standard preview across the broker boundary

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T270-signing-draft-presentation |
| Base | milestone/M4 |
| Depends on | T92, T120, T238, T239, T248, T256, T269 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7 |
| Security-sensitive | yes |

## Goal

Allow the trusted guest parent to use T239 readiness on the complete checked standard draft after private broker delivery.

## Scope

Private browser-compatible modules and tests under packages/signing/src/, plus docs/signing-browser-isolation.md. No shell changes, SQL, production frame deployment, public exports or signing.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T269 and the authenticated same-origin broker boundary in docs/signing-browser-isolation.md. Match the initiating exchange, assignment, review, session, draft, ordered granted versions, two releases and every checked page to independent trusted job facts. Use a minimal bounded projection. Keep authority, private row identities and command proofs away from the renderer. Require a real T239 local handoff, never a caller-supplied readiness boolean.
- [ ] Derive exclusive parent deadlines from authenticated remaining lifetimes and the clock sample before the request. Bound by the active T92 job and T256 expiry rules. Bind the exact port, generation and accepted result. Keep all authorized pages and visible accessible values current. Prevent reuse of stale evidence or presentations across edits, tabs or jobs.
- [ ] Exercise the T269 projection and T239 presentation with synthetic trusted observations and actual message ports when available. Cover blank pages, mismatched identities, partial delivery, timeout, loss of visibility, teardown and cancellation. Document the deployment and renderer qualification still required.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Carry the live checked draft through the authenticated display handoff.

- in_progress — Carry a live T269 checked set across the private browser handoff. Bind actual ports and display readiness to the initiating job.

- in_review — PR #667 at 898db9b. Hosted run 53162387126 passed. Independent review assigned. Review actual port, exact job, independent checked projection, browser deadlines, teardown and current display.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #667. Time can expire during the last observation. An earlier document deadline can leave the pane visible.

- changes_requested — Fix 1 assigned at 898db9b. Check time and cancellation after live observations. Re-arm retirement for an earlier deadline without requiring another user action.

- in_review — PR #667 at f0ec7e7. Hosted run 53168570213 passed. Independent review assigned. Check expiry and cancellation during the final live observation and automatic teardown after an earlier deadline.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #667. Final dispatch must check the shorter five-second presentation deadline even while the preview is still active.

- changes_requested — Fix 2 assigned at f0ec7e7. Verify the exact T239 pending request deadline after the final live observation and retire on equality before sending.

- in_review — PR #667 at 8b1ca64. Hosted run 53175384729 passed. Independent review assigned. Check the pending T239 request deadline at final dispatch. A Supabase startup failure passed on rerun.

- in_review — APPROVE. Round 3 on PR #667. Round 3 approved. Verified current display, exact job and port, early document expiry and pending request deadline. Packaged renderer and transport qualification remain.

- done — PR #667 squash-merged at 55eaf00. Round 3 approved. Verified current display, exact job and port, early document expiry and pending request deadline. Packaged renderer and transport qualification remain.
