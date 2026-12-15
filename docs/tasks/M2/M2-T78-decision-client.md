# M2-T78 Bind an explicit admin decision to an exact reviewed proposal

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T78-decision-client |
| Base | milestone/M2 |
| Depends on | T22, T57, T60, T67 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Separate the authenticated decision write and verified execution handoff from the review UI.

## Scope

Only apps/web/lib/equity decision client with tests and docs/equity-decision-client.md. No browser route, UI, service role, new database operations or worker changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Verify current authenticated workspace and administrator. Accept the exact reviewed metadata and an explicit approve or reject choice. Use T67 to check pending identity and T22 to record the decision in one bounded authenticated POST. Validate the receipt with T60. Handle uncertain decisions via exact T67 recovery. Only a verified approval for this request allows a matching T57 handoff. Keep historical recovery, current authority and posting status distinct. No implicit retry or effects on reads.
- [ ] Test stale grants, swapped revision, target, tenant, actor, digest and operation, denial, rejection, cancellation, ambiguous outcomes and verified recovery for both decisions. Verify command identity, fixed diagnostics and no execution from an unbound receipt. T29 supplies the reviewed effect and explicit human confirmation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T22, T57, T60, T67.

- in_progress — Executor assigned verified admin decision, historical recovery and approved execution handoff. Reuse T67 authority, T84 session checks and T57 transport. No actions, UI or SQL changes.

- in_progress — T78 may reuse the internal review request deadline, transport and pending details by extracting shared helpers within web lib/equity. Preserve T67 public behavior, exact bearer binding, response limits and read-only paths. No T76 or T77 edits.

- in_review — PR #160 at 8b1e203. Fresh independent review assigned.

- in_review — PR #160 at 8b1e203. Fresh reviewer assigned after interruption. Verify PostgREST scalar responses and decision recovery.

- changes_requested — R1 requires real PostgREST scalar response support and independent confirmation that the decision committed. Fix queued.

- changes_requested — Fix 1 assigned. Accept complete PostgREST scalars. Confirm the exact committed decision ID and original choice by a separate bounded read before reporting success or dispatching. Recovery alone cannot trigger execution.

- in_review — PR #160 at 3d8e2bf. Hosted run 49458021149 passed. R2 assigned after Supabase startup retry passed. Verify decision readback and no posting from an uncertain or historical receipt.

- in_review — APPROVE. Hosted run 49458021149 passed. PostgREST scalar and durable decision checks passed in attempt 4 after Supabase startup failures. Only a verified committed approval permits handoff.

- done — PR #160 squash-merged at 526ccfa. PostgREST scalar and durable decision checks passed in attempt 4 after Supabase startup failures. Only a verified committed approval permits handoff.
