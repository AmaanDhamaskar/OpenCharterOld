# M2-T43 Isolate saved simulations and approved read-only shares

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | todo |
| Branch | task/M2-T43-scenario-storage |
| Base | milestone/M2 |
| Depends on | T04, T40, T24, T102 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Define immutable private scenario snapshots, a separate internal read-only share grant and revocation.

## Scope

One scoped migration after current migrations, all policy tests and docs/scenario-security.md. No public guest access, no new ledger write route.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Store named immutable scenarios including versioned validated inputs and exact source revision independently from ledger records. Scope private reads and writes to the authorized creator under current Equity permissions. Require explicit recorded admin approval bound to the exact owner-authorized snapshot and one authenticated tenant recipient with current scope. Support read-only, expiring, revocable links with no bearer credential in the URL. Never give a recipient unrelated ledger access. Audit creation, sharing, reads and revocation.
- [ ] Test all four operations per role and tenant, altered or stale snapshots, invitation replay, expired or revoked access, replacement membership, direct table access and cross-user denial. Demonstrate no ledger write capability from any scenario operation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T40, T24.

- todo — Use T102 private snapshots. Limit T43 to owner requests, recorded admin approval, scoped read-only grants, retrieval, expiry and revocation. Test exact snapshot binding and audit.
