# M4-T241 Commit the exact guest view or download with its single-use release

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T241-signing-document-receipt |
| Base | milestone/M4 |
| Depends on | T10, T71, T79, T87, T88, T113, T231, T233, T240 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Reauthorize a fully checked T240 preparation on the original request and record its one permitted transfer in the signing journal.

## Scope

One additive private invoker migration 20261201005770 in supabase/migrations/, tests under supabase/tests/ and scripts/db/ and docs/signing-document-release.md. No activation, public access, grant changes, direct service access, browser output, signature, issuance or completion.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use fresh T233 locks after the original T240 preparation commits. Require the exact authenticated request, active workload, role, session, disclosure, operation, original deadlines, artifact set, commitment, checkpoint and authorization. Remeasure the complete T71 bindings and check the exact trusted verification verdict including T79, T229, T231 and the selected output binding. Reject stale, cancelled, ambiguous, incomplete or crossed work. Follow T87, T88 and T113.
- [ ] Commit the one-use release, consumed by this request, and one T10 viewed or downloaded event atomically. Bind the exact recipient, grant, slot, version, normalized artifact, review commitment, protected evidence reference and output kind, digest and length. Allow only verified rendered previews for standard preview requests, exact normalized PDF for a permitted standard download and only the exact permitted ciphertext in sealed mode. Keep private facts out of the event. A receipt establishes transfer authorization only. Document interruption and fresh request recovery.
- [ ] Run committed signer and viewer cases including simultaneous acceptance, rollback, changed journal, replaced scope, expiry or authority loss while waiting and duplicate use after loss. Check the event bytes, audit, distinct later preparation and denial of same-transaction preparation and substitution.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — One journal event per accepted guest transfer, including interrupted responses.

- in_progress — Implement migration 05770 and prove real T240 to T241 committed signer and viewer transfers with one-use audits, fresh proof checks, RLS and races. Directly related isolated fixtures permitted.

- in_review — PR #643 at 349f30e. Hosted run 52908794735 passed. Independent review assigned. Check the exact receipt, T10 event, transactional and post-wait deadlines, reauthorization, forced RLS, one winner, rollback and interrupted transfer controls.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #643. Prove deferred deadline rollback after acceptance and exercise an actual committed sealed signer transfer.

- changes_requested — Fix 1 assigned at 349f30e. Extend the isolated cases for late COMMIT rollback and exact sealed ciphertext with crossed-slot denial. Preserve the independent standard cases, RLS and production gates.

- changes_requested — Integrated the T237 review projection at a41ce12 before fix 1. Use the current link inventory for the isolated sealed signer.

- in_review — PR #643 at f82c106. Hosted run 52914839163 passed. Independent review assigned. Check actual sealed transfer, crossed slot denial, deferred rollback of the receipt and T10 event at late commit and independent standard cases.

- in_review — APPROVE. Round 2 on PR #643. Round 2 approved. Verified one committed T10 event per release, late commit rollback and exact sealed slot. Standard rendering and opening use synthetic outputs.

- done — PR #643 squash-merged at 6b79619. Round 2 approved. Verified one committed T10 event per release, late commit rollback and exact sealed slot. Standard rendering and opening use synthetic outputs.
