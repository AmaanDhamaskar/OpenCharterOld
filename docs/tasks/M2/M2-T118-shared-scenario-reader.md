# M2-T118 Open a shared scenario against its exact saved ledger revision

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T118-shared-scenario-reader |
| Base | milestone/M2 |
| Depends on | T43, T80, T104, T110 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T45 a read-only server operation for the signed-in recipient. Apply T43 share authority independently of the recipient’s ordinary Equity read permission.

## Scope

Server-only shared scenario reader, narrow reuse of T104 and T110 transport and parsing, tests and docs/shared-scenario-reader.md. No new privilege, SQL, UI, engine, approval, posting or share management changes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use only the verified current session, company, recipient grant and original bearer. Call T43 open_shared_scenario under the exact request UUID with no owner-management requirement. Validate the bounded audited response and return only the approved envelope and exact T80 historical prefix to server code. Reject future, incomplete, ambiguous or rolled-back results. Include a final share authorization check before disclosure to catch revocation or expiry during slow preparation. Preserve strict T80 authority, deadline and cancellation checks. Keep raw inputs and ledger data out of links and diagnostics.
- [ ] Test recipient access without management privileges, stable historical replay including revision zero and later postings, foreign users, changed grants, revocation and expiry during preparation, swapped or malformed receipts, failed audit and cancellation. Document the audited read count, server-only recomputation handoff and how T45 keeps the output read-only.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate T45 recipient authorization and historical reads from the approval and recipient pages. Reuse the T110 transport after it lands.

- in_progress — Assigned server-only recipient reads with T43 authorization before and after preparing the exact T80 historical prefix.

- in_review — PR #204 at b051330. Hosted run 49510851805 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49510851805 passed. Verified two audited opens under the same original caller, workspace and recipient grant around preparation of the exact historical revision. Rechecked expiry and revocation.

- done — PR #204 squash-merged at 7e40f3b. Verified two audited opens under the same original caller, workspace and recipient grant around preparation of the exact historical revision. Rechecked expiry and revocation.
