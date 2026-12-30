# M4-T206 Resolve a verified signer or viewer under current authority

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T206-signing-session-lock |
| Base | milestone/M4 |
| Depends on | T36, T87, T88, T112, T120, T141, T189, T192, T197, T198 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Give the worker the precise T189 state for a verified session after its pending credentials have been retired.

## Scope

Private invoker migration 20261201005700. Use supabase/migrations/, supabase/tests/ and scripts/db/ on the network-free disposable PostgreSQL harness. Document the contract in docs/signing-verified-flow.md. Preserve T87 fixed diagnostics. No new table, activation, production grants, service calls, public functions, browser changes or access to artifacts.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Support only T192 open-notice and session-logout for the original sign and view families. Check the committed T197 and T112 binding against the exact flow and T36 locator. Lock the current review, assignment, invitation, challenge, session and flow in T88 order. Match authenticated workload, configured origin, current versions, exact consumed parents and live authority. Keep historical scope separate from current eligibility.
- [ ] Reconstruct the exact T189 proof and credential verifier projection for the worker including the initial slot and precise T36 issuance time. Use T212 retry_expires_at_ms for a shortened source context when present and T162 bundle_expires_at_ms otherwise. Preserve the independently bounded verified session lifetime. Recheck all live deadlines with fresh time after waits. Allow a live session to outlast the original pending, invitation and challenge deadlines. Reject revocation, supersession, changed role, stage or purpose, cross-tenant selectors and noncurrent versions. A lookup result grants no operation. No cookies or tab secrets in SQL.
- [ ] Use T198 success controls for both families, including a rotated retry with a shorter T212 deadline, overlapping expiry and lock waits, revocation and one-field mismatches. Check the underlying transaction stays effect-free. Verify denials, unchanged journal and credentials and private ACLs. Document remaining worker proof, audit and role checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check current session use against committed verification and live parents.

- todo — Reconstruct the T189 source with its actual T212 deadline after a shortened retry.

- in_progress — Resolve both verified families and the exact source lifetime under current authority in 05700. Check with the T198 and T199 fixtures.

- in_review — PR #606 at 8ff7b07. Hosted run 52701702601 passed. Independent review assigned. Verify current authority after lock waits and the independent lifetime of both guest families.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #606. T195 can invalidate the pending admission after successful verification. The T36 session has an independent lifetime.

- changes_requested — Fix 1 assigned at 8ff7b07. Commit the actual historical retirement before lookup. Preserve exact committed binding and all current revocation checks. Update fixture projections where needed.

- in_review — PR #606 at 3e16aa4. Hosted run 52707730402 passed. Independent review assigned. Recheck the independent T36 lifetime after a committed T195 retirement.

- in_review — APPROVE. Round 2 on PR #606. Round 2 approved. Private 05700 lookup checks live authority and preserves the independent T36 lifetime after pending retirement.

- done — PR #606 squash-merged at 1118837. Round 2 approved. Private 05700 lookup checks live authority and preserves the independent T36 lifetime after pending retirement.
