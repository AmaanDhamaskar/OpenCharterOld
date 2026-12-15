# M2-T80 Bind web ledger reads to an exact grant and revision

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T80-bound-ledger-read |
| Base | milestone/M2 |
| Depends on | T60, T66, T73 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-11, REC-9, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T76, T77 and the review UI one server-only way to carry a verified Equity snapshot and grant into an authorized operation.

## Scope

Only the existing core server Equity ledger reader and its internal types, web lib/equity ledger reader and closely related helpers, their tests and docs/equity-reading.md. Preserve existing returns and worker behavior. No actions, UI, SQL, posting or audit calls.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Capture the exact current grant from the authenticated read, including membership ID and full timestamp. Bind the selection to the session user and current workspace. Support initial reads and strict continuations requiring the expected grant and revision, including zero. Support ordinary and T73 evidence reads with the trusted decoder. Keep session material out of all results, logs and errors. Provide a documented way for trusted T76 code to use the same bearer and recheck session, grant and revision before release. Use a bounded deadline and cancellation.
- [ ] Test substitutions, wrong scope, revocation, grant or bearer rotation, changed head, empty ledger, tampered selection, cancellation and timeout. Check the existing web and worker read contracts still pass and verify microsecond and integer precision.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T60, T66, T73.

- in_progress — Executor assigned exact grant and revision reads for T76, T77 and T29. Keep all existing reader return shapes and separate session material from returned data. T67 owns shared auth edits.

- in_review — PR #150 at 4dc4342. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49350782516 passed. Verified 3,678 tests and native Node 24. Exact grant, revision and workspace rechecked under one deadline.

- done — PR #150 squash-merged. Bound reads support continuation and trusted authorization. T76 validates receipts and T84 applies shared Auth safeguards.
