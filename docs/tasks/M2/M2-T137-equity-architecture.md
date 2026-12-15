# M2-T137 Reconcile the Equity architecture with the reviewed storage paths

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T137-equity-architecture |
| Base | milestone/M2 |
| Depends on | T06, T23, T24, T28, T31, T40, T43, T115, T116, T125 |
| Requirements | EQ-1, EQ-2, EQ-5, EQ-12, EQ-15, EQ-16, REC-9, REC-10 |
| Security-sensitive | yes |

## Goal

Resolve drift in the architecture guide before the M2 exit review. It currently refers to ocf_transactions, generated columns and an export job. The reviewed storage paths keep transaction objects and the posting journal under one checked revision.

## Scope

docs/ARCHITECTURE.md, a dated addition to docs/decisions/0013-equity-boundaries.md, and updates to stale future-tense descriptions of the implemented journal in docs/equity-storage.md only. No code, SQL, other documentation, policy or permission edits.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Trace the actual migrations and server entry points. Document authoritative OCF storage, transaction selection and evidence linkage, posting authority and atomicity, verified read and export, scenario isolation, the worker-only switches and authenticated sharing. Distinguish OCF import provenance from later mirror mode, and human posting authorization from corporate consent and the future agent approval. Reference the exact supporting docs and migrations. Record the implementation choice, rationale and consequences in the decision record.
- [ ] Confirm which public functions and package paths are actually available for calculation, rounding, validation and replay. Distinguish engine functions from illustrative names. Keep other milestones intact. Validate every new path and anchor and check for contradictory instructions, stale names and weakened safeguards.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — The reviewed ledger stores transactions in ocf_objects. Align the storage, journal, engine and authority descriptions with the actual implementation.

- in_progress — Assigned reconciliation of the architecture guide and decision 0013 with reviewed code and migrations. Verify referenced paths, roles, exact arithmetic and posting boundaries.

- in_review — PR #227 at d63cbbe. Hosted run 49559253799 passed. Independent review assigned to check architectural claims, decisions and links against the implementation.

- in_review — APPROVE. Hosted run 49559253799 passed. Verified 45 distinct targets and all eight anchors. T136 recipient rendering merged before this change. Attempt 2 failed the UI approval focus assertion. Attempt 3 passed and T139 addresses that timing.

- done — PR #227 squash-merged at aab3458. Verified 45 distinct targets and all eight anchors. T136 recipient rendering merged before this change. Attempt 2 failed the UI approval focus assertion. Attempt 3 passed and T139 addresses that timing.
