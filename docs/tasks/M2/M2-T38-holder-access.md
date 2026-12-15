# M2-T38 Restrict a stakeholder projection to one verified holder

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T38-holder-access |
| Base | milestone/M2 |
| Depends on | T23, T24, T20, T81, T88, T96, T99 |
| Requirements | EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give a verified user access to their own holdings without granting general Equity visibility.

## Scope

Internal worker projection over T20 using the T96 authorized source and T99 adapter, focused tests and docs/holder-access.md. T81 and T96 own the database boundaries. No migrations, transport registration or package export changes. Do not grant the underlying ledger or broad document access. No guest expansion.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T81’s audited binding of the authenticated holder to an exact OCF stakeholder row. Never rely on name or email alone. Deny ambiguous, stale, replaced, cross-company and revoked mappings. Limit the projection to the holder’s own amounts, vesting inputs, identities and safe document references with independent current authorization. Omit links unless the exact holder and version are verified. Keep other holder names, quantities, financing details and privileged evidence private.
- [ ] Test every projection operation and role, foreign and unverified identities, user-controlled IDs, reassignment and revocation. Require current authority again at document access. No SQL ownership arithmetic.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T23, T24, T20.

- todo — T81 owns mapping, authority and revocation. Limit this migration to the restricted projection and final authorization checks against T81. Reuse T20 for arithmetic.

- todo — Reuse T88 strict session authority in all holder checks, including projection and delivery.

- todo — Use T96 for SQL and final binding checks. T38 now owns only the restricted worker-side projection with T20 and its tests. Do not create another migration. Keep raw replay inputs and other holders private.

- todo — Use T99 for private bounded replay. Output only the exact authorized holder’s balances and vesting using T20. No unrelated labels, links, source IDs or quantities.

- in_progress — Assigned the internal holder-only projection over T99 and T20. Keep broad replay and original source material private. No public exports or transport changes.

- in_review — PR #182 at 72cce4b. Hosted run 49486200726 passed. Fresh review assigned. T107 owns transport and T108 checks separate vault authority for T39.

- changes_requested — Round 1 requires negative isolation tests for active warrants and pending deliveries.

- changes_requested — Fix 1 assigned. Verify both active positions are excluded from the projection for a different authenticated holder.

- in_review — PR #182 at ea63c19. Hosted run 49488438424 passed. Round 2 assigned to verify holder isolation and both new negative cases.

- in_review — APPROVE. Hosted run 49488438424 passed. Round 2 confirmed both isolation fixes. Founder B has 3,925,000 shares and 50,000 vested and 250,000 unvested options. T108 handles document authorization separately.

- done — PR #182 squash-merged at b6fd1c6. Round 2 confirmed both isolation fixes. Founder B has 3,925,000 shares and 50,000 vested and 250,000 unvested options. T108 handles document authorization separately.
