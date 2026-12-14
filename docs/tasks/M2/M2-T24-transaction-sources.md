# M2-T24 Bind transactions to exact instruments and consents

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T24-transaction-sources |
| Base | milestone/M2 |
| Depends on | T23 |
| Requirements | EQ-5, EQ-8, EQ-11, REC-10, ROLE-3 |
| Security-sensitive | yes |

## Goal

Record and verify existing corporate approval and instrument evidence for Equity transactions.

## Scope

One new migration with role tests, documentation and integration of evidence with the approved posting path only. No amendments to applied files. No authority to create a legal approval.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Link an OCF transaction to its authenticated company and exact accessible nonprivileged Equity document versions for instrument and approving consent evidence. Treat missing documents or consent as review findings. Never equate an admin’s posting decision with a corporate consent. Bind supplied links to the reviewed request and reject changed or foreign references. Preserve audit and history.
- [ ] Test RLS and privileges for all operations and roles. Verify missing and same-title evidence, immutable versions, privilege and tenant boundaries, grant changes, stale requests and transaction atomicity. Document the future governance consent link.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T23.

- in_progress — Sole migration executor assigned exact transaction evidence. Preserve T23 atomicity and T25 read boundaries. Expose authorized version links and distinguish missing instruments from missing consents.

- in_review — PR #137 at 6b01ca4. Fresh independent review assigned.

- changes_requested — Round 1 requires the two CE stakeholder transaction types on submission and read, foreign-grant denial and per-version catalog removal coverage. Queued for the next executor.

- changes_requested — Fix 1 assigned. Align proposal and read transaction classification in the new migration and prove the read-side denials under grant and catalog changes.

- in_review — PR #137 at 445dd3f. Submission and retrieval cover both stakeholder change events. Rollback tests exercise foreign grants and catalog changes. Second independent review assigned.

- in_review — APPROVE. Hosted run 49324428881 passed. Rollback-only database checks, 47 OCF transaction types, foreign and stale grants and independent version suppression verified.

- done — PR #137 squash-merged. Evidence read approved in round 2. Includes both stakeholder change events and separate instrument and consent checks.
