# M2-T77 Stage native and import proposals from the web server

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T77-proposal-submission |
| Base | milestone/M2 |
| Depends on | T57, T60, T66, T80 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, REC-8, ROLE-3 |
| Security-sensitive | yes |

## Goal

Provide the shared server entry for T30 and the T32 to T34 forms to request review without approving a posting.

## Scope

Only apps/web/lib/equity proposal submission code and tests plus docs/equity-submission.md. No public server action, UI, SQL, worker changes, posting or approvals.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use the authenticated workspace and T66 to verify the expected company, actor, exact grant, role and revision. Preserve native and import source bytes, ordered names, exact evidence links and a stable submission ID. Construct only the appropriate T56 proposal command and submission digest, dispatch through T57. Handle stale selection, cancellation, invalid data and uncertain acknowledgements explicitly. Never retry automatically or describe a proposal as a committed change.
- [ ] Verify both command shapes and digests independently with real synthetic examples. Test bounded input sizes, duplicate or unsupported links, wrong roles, malformed frames, changed session, stale revision, ambiguous results and no credential, evidence or payload disclosure. Document how a caller binds a retry to the same submission.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T57, T60, T66.

- todo — Use T80 to pin the actor, grant and revision before proposal dispatch.

- in_progress — Executor assigned authenticated submission of native and import proposals using T80, T84 and T57. Keep the original selection and submission identity. T78 and T76 own separate decision and export clients.

- in_progress — Permit small internal T80 and T57 extensions in web lib/equity to bind the same session at dispatch. Do not pass bearer material to caller-provided callbacks, return credentials or change other callers.

- in_review — PR #162 at 0c191c7. Hosted run 49370363800 passed. Awaiting independent review.

- in_review — PR #162 at 0c191c7. Fresh reviewer assigned for the exact submission and session binding.

- in_review — APPROVE. Hosted run 49370363800 passed. Both submission digests and exact session binding verified. The same commit passed after the T91 fixture failure. An absent pending entry cannot resolve an uncertain submission.

- done — PR #162 squash-merged at 4ec4ed1. Both submission digests and exact session binding verified. The same commit passed after the T91 fixture failure. An absent pending entry cannot resolve an uncertain submission.
