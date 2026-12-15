# M2-T134 Bind interactive simulations to an authorized Equity opening

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T134-simulator-session |
| Base | milestone/M2 |
| Depends on | T03, T40, T80, T120, T130 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give T41 and T42 a shared server-only way to simulate confirmed inputs against one live authorized opening. Support the published example as editable fictional inputs.

## Scope

Web server-only helpers under apps/web/lib/equity for simulation and the T03 preset, their tests and docs/simulator-session.md. No UI, actions, persistence, worker, SQL, library changes or new endpoints.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T80 to bind the current authenticated company, actor, grant and revision. Provide the server caller with the confirmed selection and the minimal authorized choices needed for a dated ledger baseline. Validate a bounded T40 envelope on each simulation and recheck access for both approved and hypothetical baselines. Bind the inclusive date and exact ledger revision for ledger scenarios. Reject stale or substituted selections, result injection and foreign data. Use only T40 for computations. Keep the authorized OCF prefix private.
- [ ] Provide an input-only, editable fictional T03 Series A preset. Never import test code or expected values into production. Return a confirmed envelope and a successful T40 result to the server caller for T130 and a possible separate save. Define safe errors and document the T41 handoff. No automatic saves, shares, approvals or ledger writes.
- [ ] Verify the published case and a changed buyer or round, a dated ledger opening, wrong grant, scope loss, changed revision, invalid envelopes and unsupported combinations with the real engine and isolated test data. Confirm that no write path runs.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Split live authorization, exact opening and preset verification from T41 so the UI task can focus on accessible interactive controls and browser evidence.

- in_progress — Assigned the T80 server session, verified T40 envelope and editable T03 Series A inputs. T41 owns the interactive controls.

- in_review — PR #221 at 7726073. Hosted run 49544808721 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49544808721 passed. Round 1 verified the exact Series A price of USD 3000000/2691941, 17,946,273 closing shares and 18,843,587 after edits. Both baseline types require a live grant and ledger revision.

- done — PR #221 squash-merged at 88b15c9. Round 1 verified the exact Series A price of USD 3000000/2691941, 17,946,273 closing shares and 18,843,587 after edits. Both baseline types require a live grant and ledger revision.
