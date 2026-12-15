# M2-T69 Validate the complete proposed ledger for review and execution

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T69-posting-preview |
| Base | milestone/M2 |
| Depends on | T13, T21, T24, T60, T82, T95 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, EQ-8, EQ-11, REC-9 |
| Security-sensitive | yes |

## Goal

Keep the authoritative preview and the human review on the same deterministic engine. T27 supplies verified inputs and rechecks at execution.

## Scope

Pure packages/equity posting validation, dedicated server export, tests and docs/equity-preview.md. No network, authorization, mutation or UI. Coordinate package exports.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Check the entire ordered result against pinned schemas, reference and replay checks, source, transaction evidence identities, and cumulative T23, T25 and T13 capacity. Retain original objects. Handle the issuer once, preserve import metadata and require a validating re-export. Report exact affected IDs, effects and T21 findings. Distinguish hard validation errors from review findings including missing instruments and consents. Never imply approval.
- [ ] Cover imports, incremental proposals, cross-batch references, stale duplicates, overspend and unsupported history, byte and count boundaries, evidence substitutions, checks on old and new positions, deterministic order and input immutability. Use golden examples and real validation code.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T13, T21, T24, T60.

- todo — Use T82 for cumulative ledger and validated export capacity. Require full T15 and engine replay and transaction evidence checks for both preview and execution.

- todo — Use T95 to combine existing and pending evidence, then T21 for findings. Validate the whole revision through T82 and replay.

- in_progress — Assigned the equity server preview API. Cover preparation before a proposal has a request ID, pending review and approved execution. T40 waits for this export.

- in_review — PR #186 at 5db51ca. Hosted run 49490561478 passed. Fresh independent review assigned.

- changes_requested — Round 1 requires a stable comparison date for both ledgers, explicit handling of open settlements and exact class conversion effects. First in queue for the next executor.

- changes_requested — Fix 1 assigned. Compare both revisions on a stable bound date, identify previously unresolved settlements and show the full class and security conversion changes.

- in_review — PR #186 at cdc64da. Hosted run 49494535972 passed. Round 2 assigned for stable comparison dates, open warrant settlement and class conversion effects.

- changes_requested — Round 2 confirmed the stable cutoff and stock conversion changes. Award and warrant equivalents are missing.

- changes_requested — Fix 2 assigned. Reconcile affected IDs against the full diluted position basis, including outstanding awards and fixed warrants. Test ratio-only changes with exact results.

- in_review — PR #186 at 11d6758. Hosted run 49497303917 passed. Round 3 assigned for exact effects on diluted positions and their security IDs.

- in_review — APPROVE. Hosted run 49497303917 passed. Round 3 verified a shared comparison cutoff, open warrant settlement and exact class conversion effects on stock, RSUs, warrants and reserves. Both prior findings resolved.

- done — PR #186 squash-merged at cd5a90d. Round 3 verified a shared comparison cutoff, open warrant settlement and exact class conversion effects on stock, RSUs, warrants and reserves. Both prior findings resolved.
