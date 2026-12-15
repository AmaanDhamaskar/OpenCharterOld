# M2-T147 Document first paint behavior for confirmed simulator results

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T147-simulator-design |
| Base | milestone/M2 |
| Depends on | T41, T44, T130 |
| Requirements | EQ-13, EQ-14, EQ-15, EQ-16 |
| Security-sensitive | yes |

## Goal

Reconcile the two motion rules in DESIGN.md with the simulator’s explicit confirmation and authorized server rendering.

## Scope

Only docs/DESIGN.md and a short docs/decisions/0018-simulator-results.md. No runtime code, fixture or test edits. This is a design clarification under the milestone drift review.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Check the actual result lifecycle for the interactive simulator and authorized saved and shared scenarios. Explain that editing inputs invalidates a previous result. A confirmed new calculation paints fresh exact values without displaying older or intermediate digits. Preserve the general rule about rolling changed digits for in-place updates, reduced motion, keyboard access, and desktop and compact layout guidance.
- [ ] Link the decision to the relevant implementation, browser and unit checks and product requirements. Verify links and the statements against sources. Include the tradeoff, what changed in the guide and when to revisit. Do not imply an animation has been implemented or that the calculator requires new permissions.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — The simulator guide calls for rolling digit changes, while the same guide prohibits motion on first paint. T130 and T41 clear stale results and render a fresh table. Document this deliberate choice.

- in_progress — Assigned a documentation-only design reconciliation. Verify observed first-paint behavior, absence of stale comparisons and existing motion checks against the source before recording the decision.

- in_review — PR #244 at c188a9b. Hosted run 49630631126 passed. Independent review assigned to check the documented motion decision, result lifetime and links against the integrated simulator and exit tests.

- in_review — PR #244 at c188a9b. The review rerun passed but no verdict survived the workspace restart. A fresh reviewer is repeating the independent check before merge.

- in_review — APPROVE. Hosted run 49630631126 passed. Round 1 approved. Decision 0018 clarifies motionless first paint for each newly confirmed simulator result and authorized replay.

- done — PR #244 squash-merged at 9ac3cea. Round 1 approved. Decision 0018 clarifies motionless first paint for each newly confirmed simulator result and authorized replay.
