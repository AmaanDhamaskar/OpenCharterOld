# M4-T291 Reserve pending grant identities under the Equity company lock

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T291-signing-grant-reservations |
| Base | milestone/M4 |
| Depends on | T51, T87, T88, T89, T113, T135, T237, T263, T273 |
| Requirements | SIG-7, SIG-8, EQ-1, EQ-7 |
| Security-sensitive | yes |

## Goal

Protect the two identifiers a pending grant creates from other proposals and postings. Keep all admission and linkage disabled pending the complete private workflow. Follow ADR 0060, including the collision and lifecycle rules in docs/signing-grants-handoff.md.

## Scope

One additive migration 20261201005850 in supabase/migrations/, isolated rollback tests in supabase/tests/, scripts/db/ and docs/signing-grant-reservations.md. Private immutable reservation storage, creation checks and guards only. No public grants, changes to OCF or Equity arithmetic, proposal submission, approval, posting or activation. No live reservation entry point yet.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Model one logical grant per company with distinct immutable original OCF transaction and issuance security IDs. No collision across either class within a company. Preserve exact text and bound index entries under the M2 rules. No lossy normalization. Keep source terms in the validated OCF source. Under the existing Read Committed company lock check fresh committed objects, proposals and prior reservations on admission. Reject any competing prior creation and preserve history. Do not allow a browser or worker to create reservations.
- [ ] Guard actual M2 submission, approval and posting atomically under their existing company lock. Check all created object IDs and issuance security IDs in the immutable native or import batch against both classes even when the caller omits a signing reference. Follow packages/equity/src/ocf/security-relationships.ts. Subject and result references do not create identities. Keep existing approval, rejection, authority, historical recovery and posting semantics. Deny every collision until the separate exact candidate gate is ready. No bypass setting, new public function or caller flag.
- [ ] Exercise the real M2 operations under their existing roles. Test both collision directions across all supported issuance families, a second tenant, multiple objects, exact text, stale membership, an existing proposal or posting, conflicting requests at decision and posting, a legitimate later lifecycle reference, and no leaked audit, event or ledger writes on failure. Include competing reservations and submissions in both lock orders with disposable PostgreSQL. Document the distinction between a storage guard and a human-authorized origin freeze.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize reservation storage after T263. Keep ordinary lifecycle references and the M2 review and posting authority intact.
