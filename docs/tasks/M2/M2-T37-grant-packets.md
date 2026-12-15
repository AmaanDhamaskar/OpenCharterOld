# M2-T37 Prepare grant packets and an approval-bound signature handoff

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T37-grant-packets |
| Base | milestone/M2 |
| Depends on | T36, T24 |
| Requirements | EQ-5, EQ-7, REC-10 |
| Security-sensitive | yes |

## Goal

Generate a human-reviewable draft grant packet from the approved grant and route an explicit send request for the signing milestone.

## Scope

Grant packet assembly, review page, typed handoff, tests and docs/grants.md. Coordinate persistence tasks separately. No external send or automatic signature.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Generate a deterministic draft from exact grant, holder, terms and sources. Require current admin review and approval before any signature request. Bind recipients, evidence and document versions. Prepare a tested adapter for M4 with a safe unavailable state until configured. Include a restricted stock 83(b) review reminder with reviewer role and source, no unsourced legal claim.
- [ ] Test changed grant or evidence, stale or revoked authority, missing signer, denial, disabled handoff and idempotency. No automatic effect, ledger mutation or false delivered status.
- [ ] For direct restricted stock with fixed-date terms and no inline installments, show the original lot’s exact dated tranches as shares in the draft and bind them to the reviewed packet. Verify those dates and amounts in a browser, preserving the treatment of pending, contingent and explicit installments.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T36, T24.

- in_progress — Assigned a deterministic grant packet from approved records and explicit administrative review. Bind the handoff to exact parties, action and evidence. M4 will record signing approval and enable sending. Keep this adapter unavailable and effect-free.

- in_review — PR #233 at 1d67d0a. Hosted run 49575524219 passed. Fresh review assigned for exact source and party bindings, current admin checks and safe unavailable signature handoff.

- changes_requested — Review 1 requests plain-language pending vesting terms, aligned future-date eligibility and exact adapter payload and retry assertions. Fix queued.

- changes_requested — Fix 1 assigned on PR #233 at 1d67d0a. Align eligibility, explain contingent vesting and verify the exact disabled handoff payload and repeat key.

- in_review — PR #233 at 8ec8ffc. Hosted run 49581210554 passed. Round 2 assigned to check the future cutoff, plain-language vesting terms and exact evidence, recipient and idempotency key on each handoff.

- changes_requested — Review 2 requests accurate award units, expiry and human-readable fixed-date schedules in the grant packet.

- changes_requested — Fix 2 assigned on PR #233 at 8ec8ffc. Reuse the original grant interpretation and verify the 12-option fixture showing 3 and 9 around the July 15 expiry.

- in_review — PR #233 at cbc031e. Hosted run 49586069531 passed. Round 3 assigned after verifying award type, units and expiry. The 12-option fixture marks nine of the twelve options as scheduled after expiry.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — I verified that the packet checks direct stock eligibility but discards the original lot’s schedule. Extend the task to display that schedule so a reviewer can check dates and quantities before confirming.

- changes_requested — Revised task assigned at cbc031e on PR #233. Reuse the direct-stock schedule from T36 and verify the rendered restricted-stock packet.

- in_review — PR #233 at 8957254. Hosted run 49590929438 passed. Round 4 assigned. Verify that the original stock lot’s schedule is rendered and bound to the reviewed draft, including one share on July 1 and three on August 1.

- in_review — APPROVE. Hosted run 49590929438 passed. Round 4 approved. Verified the four-share original lot and the 12-option expiry case in the draft. The administrator reviews exact source and recipient bindings. M4 owns recorded signature approval and dispatch.

- done — PR #233 squash-merged at f916ff4. Round 4 approved. Verified the four-share original lot and the 12-option expiry case in the draft. The administrator reviews exact source and recipient bindings. M4 owns recorded signature approval and dispatch.
