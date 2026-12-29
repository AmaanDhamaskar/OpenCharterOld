# M4-T184 Rotate the code-entry proofs for an explicit redemption continuation

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T184-signing-code-rotation |
| Base | milestone/M4 |
| Depends on | T87, T88, T120, T155, T162, T163, T176, T183 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Support lost redemption responses without reissuing a code or allowing stale command proofs to regain authority.

## Scope

Migration 20261201005650 under supabase/migrations/, tests in supabase/tests/ and scripts/db/, and docs/signing-code-entry.md. Preserve T162 immutable assignment history. Use only private invoker commands. No grants, sessions, code comparison, delivery or application activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Retain bounded current state per tenant and assigned flow with an exact T162 parent. Preserve the original correlation and one source deadline. Use the existing T183 lookup and lock order. Ensure every current-state read resolves the latest bundle, including after retirement. Never fall back to the original generation after rotation. Reject absent or crossed source authority, expiry equality, same-transaction issuance and stale current generation.
- [ ] Require the worker's checked retained-proof verdict for the exact locked operation. Under those same locks, recheck all applicable live facts, commit one increasing uint32 sequence and one next command generation with four new, distinct T155 verifiers. Keep the original binding, cookie, tab, start date, immutable challenge, source and deadlines. Use database-stamped times and exact T155 durable projection checks. Apply existing verifier reuse protections across both stores and active rotations. Reject overflow and repeated or decreasing sequences. Retire the retained source on valid successor admission and invalidation. Keep retirement effective even if subsequent work fails. Specify the separate committed admission boundary. Never re-enable a retired source.
- [ ] Cover first continuation, lost response followed by a higher sequence, simultaneous sequences, stale proof generations, explicit retirement, crossing, expiry while waiting and rollback. Preserve exact meter, mail, credential, receipt and journal counts. Verify fixed T87 failures and no provisional release.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Install fresh code-entry proofs and a monotonic continuation sequence against the committed assignment.

- in_progress — Migration 05650 rotates the exact command bundle after explicit redemption continuation and enforces irreversible retirement.

- in_review — PR #587 at 795c447. Hosted run 52606666162 passed. Independent review assigned. Check rotation sequence, current-state resolution, expiry after waits and irreversible retirement.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #587. Bound authority invalidation must permanently retire the source. Both reciprocal verifier guards need coverage.

- changes_requested — Fix 1 assigned at 795c447. Retire the source on bound authority invalidation under the existing lock order and prove restoration cannot revive it. Test T156 and T162 inserts against active rotations.

- in_review — PR #587 at fc5753a. Hosted run 52615005147 passed. Independent review assigned. Round 2 checks permanent retirement on bound authority invalidation and reciprocal verifier guards.

- in_review — APPROVE. Round 2 on PR #587. Round 2 approved. Explicit continuation rotates the bundle. The invalidation writer must commit permanent retirement with the bound authority change.

- done — PR #587 squash-merged at c1b33a2. Round 2 approved. Explicit continuation rotates the bundle. The invalidation writer must commit permanent retirement with the bound authority change.
