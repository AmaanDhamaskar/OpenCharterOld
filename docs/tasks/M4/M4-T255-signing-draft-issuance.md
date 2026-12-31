# M4-T255 Record and rotate one verified standard signer’s draft proofs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T255-signing-draft-issuance |
| Base | milestone/M4 |
| Depends on | T87, T88, T113, T206, T224, T231, T234, T235, T241, T248 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7 |
| Security-sensitive | yes |

## Goal

Keep one durable, transaction-bound progression from the committed T234 consent to an active proof for a distinct signature confirmation.

## Scope

One additive invoker migration 20261201005775 in supabase/migrations/, isolated tests in supabase/tests/ and scripts/db/, directly related private T248 proof and issuance lifecycle code and fixtures in packages/signing/src/ and docs/signing-draft-requests.md. No actual signature, production grants, changes to applied migrations, shell changes or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Resolve the original T206 authenticated standard signer, T224 disclosure, T234 consent, current approved review and pending T231 stage. Match the T248 worker verdict to these facts, the original exchange, admitted command, scoped session, operation, workload, authenticated login and role, physical transaction and exclusive deadlines. Carry out full worker-side review verification outside the short lock window. Require exact live agreement inside it.
- [ ] Commit the T248 durable issuance and restricted audit under T87, T88 and T113. Bootstrap once from the original committed consent exchange. Rotate only the exact live predecessor, first to submission and then to affirmation of one specific fresh checked draft and authorized ordered page set. Bind each to its worker-owned request and deadline. Retire on replacement, edit, cancellation, revocation or loss of authority. Provide a locked exact confirmation lookup and one-use consumption for the later T249 transaction. Persist only scoped verifiers and necessary private identifiers. Never store the token, raw values, low-entropy value hashes or presentation pixels.
- [ ] Exercise the real T248 handoff against committed synthetic signer records. Cover stale or duplicate command, missing predecessor, viewer and sealed denial, original exchange mismatch, wrong draft, edits back to the same values, simultaneous rotations, rollback, cancellation, late commit and lost reply. Require authentic current inputs on every successful step. Keep SQL diagnostics private. Document the separate T238 rendering and T249 effect gates.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Persist only the active scoped verifiers and restricted transition evidence before T249.

- in_progress — Implement migration 05775 and real T248 proof progression using the T241 isolated harness. Bind every issuance to its original request and reserve one live confirmation for T249.

- in_review — PR #646 at 88d371b. Hosted run 52926673117 passed. Independent review assigned. T235 and T248 committed fixture, one active proof and forced RLS checks passed.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #646. Fix deferred execution role, exact checked draft binding, durable retirement and committed consumption.

- changes_requested — Fix 1 assigned at 88d371b. Address all four findings including separate execution roles and the private T248 issuance lifecycle.

- in_review — PR #646 at 5c568d9. Hosted run 52935791693 passed. Independent review assigned. Round 2 covers commit roles, checked draft deadline, committed terminal actions and exactly one consumption.

- in_review — APPROVE. Round 2 on PR #646. Round 2 approved. Commit under a separate login, draft binding, all retirement reasons and one-use consumption verified. T266 checks the combined revision.

- done — PR #646 squash-merged at d60f26d. Round 2 approved. Commit under a separate login, draft binding, all retirement reasons and one-use consumption verified. T266 checks the combined revision.
