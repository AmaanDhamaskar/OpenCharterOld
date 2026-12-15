# M2-T43 Isolate saved simulations and approved read-only shares

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T43-scenario-storage |
| Base | milestone/M2 |
| Depends on | T04, T24, T88, T102 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Authorize an expiring read-only link to a single immutable T102 scenario. Record the owner's request, admin approval, access and revocation separately from the ledger.

## Scope

One scoped migration after current migrations, all policy tests and docs/scenario-security.md. No public guest access, no new ledger write route.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Bind to the stored T102 snapshot with its exact owner, engine version and source revision. Preserve T102 private isolation. Require explicit recorded admin approval bound to the exact owner-authorized snapshot and one authenticated tenant recipient with current scope. Support read-only, expiring, revocable links with no bearer credential in the URL. Never give a recipient unrelated ledger access. Audit creation, sharing, reads and revocation.
- [ ] Bind all parties to exact current company grants, strict signed-in sessions and verified users. Use an internal recipient with existing Equity read rights. Approve only an immutable owner request. Recheck approval, expiry and authority before revealing any private inputs. Do not reveal unrelated scenario data or grant broader workspace rights. Keep links free of authorization tokens. Validate concurrent revocation and membership changes under lock.
- [ ] Test all four operations per role and tenant, altered or stale snapshots, invitation replay, expired or revoked access, replacement membership, direct table access and cross-user denial. Demonstrate no ledger write capability from any scenario operation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T40, T24.

- todo — Use T102 private snapshots. Limit T43 to owner requests, recorded admin approval, scoped read-only grants, retrieval, expiry and revocation. Test exact snapshot binding and audit.

- todo — T102 owns the immutable input contract. T43 can bind approvals to it before T40 ships. T44 and T45 still require T40 for validation and replay.

- in_progress — Sole migration executor assigned authenticated owner requests, exact admin approval and read-only scenario access bound to T102.

- in_review — PR #181 at 0fcf0cb. Hosted run 49482399585 passed. Fresh independent review assigned.

- changes_requested — Round 1 needs evidence of durable audit writes under commit-only gateway configuration and successful finance access in the second tenant with overlapping identifiers.

- changes_requested — Fix 1 assigned. Require commit-only mode and exercise authenticated PostgREST audit durability in the isolated local stack. Cover tenant-specific finance approval, reads and revocation.

- in_review — PR #181 at 212f7fe. Hosted run 49484833456 passed. Round 2 assigned to verify second-tenant finance isolation and committed audit entries after normal and rollback-requested reads.

- in_review — APPROVE. Hosted run 49484833456 passed. Round 2 verified exact approval and recipient grants, two-tenant isolation, concurrent revocation and committed audits on the local gateway. Require commit-only mode on deployment.

- done — PR #181 squash-merged at 0328c40. Round 2 verified exact approval and recipient grants, two-tenant isolation, concurrent revocation and committed audits on the local gateway. Require commit-only mode on deployment.
