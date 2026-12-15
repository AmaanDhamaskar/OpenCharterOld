# M2-T38 Restrict a stakeholder projection to one verified holder

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | todo |
| Branch | task/M2-T38-holder-access |
| Base | milestone/M2 |
| Depends on | T23, T24, T20, T81, T88, T96 |
| Requirements | EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give a verified user access to their own holdings without granting general Equity visibility.

## Scope

Scoped holder mapping and restricted projection in one new migration, RLS tests, docs/holder-access.md. Do not grant the underlying ledger or broad document access. No guest expansion.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Bind current authenticated users to tenant-local OCF stakeholder IDs by explicit, audited admin action. Never rely on name or email alone. Deny ambiguous, stale, replaced, cross-company and revoked mappings. Limit the projection to the holder’s own amounts, vesting inputs, identities and safe document references. Keep other holder names, quantities, financing details and privileged evidence private.
- [ ] Test every operation and role, direct table restrictions, foreign and unverified identities, user-controlled IDs, reassignment and revocation. Require current authority again at document access. No SQL ownership arithmetic.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T23, T24, T20.

- todo — T81 owns mapping, authority and revocation. Limit this migration to the restricted projection and final authorization checks against T81. Reuse T20 for arithmetic.

- todo — Reuse T88 strict session authority in all holder checks, including projection and delivery.

- todo — Use T96 for SQL and final binding checks. T38 now owns only the restricted worker-side projection with T20 and its tests. Do not create another migration. Keep raw replay inputs and other holders private.
