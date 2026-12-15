# M2-T27 Validate proposed batches and apply only approved revisions

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T27-posting-service |
| Base | milestone/M2 |
| Depends on | T12, T15, T21, T24, T26, T25, T60, T66, T68, T69, T73 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, EQ-8, EQ-11, ROLE-3 |
| Security-sensitive | yes |

## Goal

Implement worker orchestration for native and imported OCF batches at the guarded Equity boundary.

## Scope

Worker Equity command handlers, matching tests and docs/equity-service.md. Use a narrow testable storage interface. Coordinate any changes to package exports or service registration separately.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Bind operation and expected revision to the current actor’s verified company. Read a complete ledger and validate every native or imported payload, references, supported transitions, evidence and review findings against the full result before preparing the immutable human review. Revalidate the exact proposed set before commit, independent of client and model assertions. Preserve validated OCF data and bind approval, source, digest, authority and revision to the write.
- [ ] Mock only I/O in unit tests. Cover invalid official schemas, malformed data, unapproved and substituted requests, revoked scopes, duplicate or concurrent delivery, loss of acknowledgement, malformed receipts and failed review. No sensitive data in logs or unapproved writes.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T12, T15, T21, T24, T26.

- todo — Check resulting ledger capacity before requesting review. Respect the T23 and T25 cumulative row and byte limits as well as the tighter of all applicable decoder and export limits.

- todo — Use shared verified inputs. Validate the complete resulting ledger, evidence and export capacity before proposal and execution.

- todo — Compose T26 operations using shared snapshots, verified storage calls and the same deterministic preview as the reviewer. Recheck inputs at execution.

- todo — Read existing transaction evidence via T73 alongside T66 before validating a proposal or its execution.

- in_progress — Assigned worker command handlers and complete T69 verification. Keep startup disabled until T28. Use T73 for posted evidence and validate the same proposal at execution.

- in_review — PR #196 at b61a821. Hosted run 49502039008 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49502039008 passed. Verified complete preparation and approval checks, exact posting and lost receipt recovery. T28 registers the service after T114 and T116.

- done — PR #196 squash-merged at 9b3721c. Verified complete preparation and approval checks, exact posting and lost receipt recovery. T28 registers the service after T114 and T116.
