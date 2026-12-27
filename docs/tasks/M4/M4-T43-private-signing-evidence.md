# M4-T43 Bind protected address evidence to the exact signing event

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T43-private-signing-evidence |
| Base | milestone/M4 |
| Depends on | T10, T15, T42 |
| Requirements | SIG-3, SIG-5, SIG-7, REC-6, ROLE-5 |
| Security-sensitive | yes |

## Goal

Preserve one authoritative encrypted address projection for each recorded signature, separate from viewing analytics and shared PDFs.

## Scope

One additive migration in supabase/migrations, rollback-only supabase/tests and docs/signing-address-evidence.md. Use T10, T15 and decisions 0030 and 0035. Private records only. No telemetry, guest endpoint, certificate generation, purge operations or grants to services.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Reference the exact tenant, envelope, immutable review, mode, recipient assignment, signed event, sequence and evidence resource. Require the event principal to be that recipient and the evidence ID to match the committed event. Prevent a projection being reused, rebound, replaced or attached to an unrelated event. Accept only the strict bounded T15 encrypted wrapper. Preserve the event journal and its existing append contract.
- [ ] Document the later signature transaction that saves both event and encrypted evidence atomically, including unavailable provenance, and the separate authority, committed access audit and decryption checks for projection. Describe retention, holds and how a future authorized disposal operation will preserve the opaque journal links. No analytics purge may touch this record.
- [ ] Test exact binding and denial of cross-scope, wrong mode, event type, assignment, evidence ID, malformed wrapper, duplicate attachment and unauthorized mutation. Keep fixtures synthetic and bounded.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Protect SIG-7 evidence beyond the viewer analytics lifecycle.

- in_progress — Tie encrypted address evidence to its exact recipient signature event. Keep all evidence independent of viewer analytics.

- in_review — PR #437 at 6d38b46. Hosted run 52034788500 passed. Independent review assigned. Check exact event, recipient, evidence and mode binding as well as ACL and RLS denials for each role.

- changes_requested — Round 1 on PR #437. Two eligible events can carry the same T15 context. The first inserted projection could select the wrong event.

- changes_requested — Fix 1 assigned at 6d38b46. Reject ambiguous attachment regardless of insertion order, keep existing journal semantics and add reversed-order coverage under the correct lock.

- in_review — PR #437 at 6e0ba6a. Hosted run 52040921799 passed. Independent review assigned. Check first-insert ambiguity in either order, serialization, role isolation and journal compatibility.

- changes_requested — Round 2 on PR #437. Require real contention between a pending append and attachment, then verify rejection on retry.

- changes_requested — Fix 2 assigned at 6e0ba6a. Extend the T33 disposable test via scripts/db/signing_journal_race_cases.sh and an evidence-specific test helper only. Apply the remaining migrations through 05350 inside the fixture. Preserve all checks and avoid shared harness edits.

- in_review — PR #437 at cc539a4. Hosted run 52044741283 passed. Independent review assigned. Verify the two-session lock denial and both ambiguity checks after the second append commits.

- in_review — APPROVE. Hosted run 52044741283 passed. Round 3 approved. Private evidence is bound to one exact signature. Concurrent and ambiguous attachments fail closed.

- done — PR #437 squash-merged at 8522119. Round 3 approved. Private evidence is bound to one exact signature. Concurrent and ambiguous attachments fail closed.
