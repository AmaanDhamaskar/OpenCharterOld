# M2-T108 Check exact holder instrument references against independent vault authority

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T108-holder-instruments |
| Base | milestone/M2 |
| Depends on | T24, T81, T88, T96, T106 |
| Requirements | EQ-5, EQ-10, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T39 an independently authorized way to discover and recheck the signed-in holder’s own instrument version references. A mapping alone grants no document rights.

## Scope

One scoped migration after T106, isolated policy and concurrency tests and docs/holder-instruments.md. Reuse T81, T24 and vault permissions. No new access grants, privileged files, changes to existing vault APIs, document contents, worker routing or UI.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind to the exact live verified user, company, grant and T81 self-mapping under the documented lock order. Return only bounded, nonprivileged, currently authorized vault instrument references on posted issuances to that stakeholder. Keep the security identity and exact document/version IDs. No consents, unrelated stakeholders, settlement parent evidence, broad ledger rows or unverified source links. Deny ambiguous or unrelated associations. Confirm exact binding, reference and current authorization again for the selected version before any holder delivery. Keep the M1 audited vault download mandatory.
- [ ] Test all roles, holder without independent document authority, cross-tenant and same-title confusion, revoked or replaced binding and membership, stale or wrong versions, changed catalog or scope, unauthorized Auth, concurrency and direct access. Audit successful sensitive access without leaking contents. Preserve T38 projection access independently of document eligibility.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T38 keeps the full ledger private and returns no document links. T39 needs a separate current check for its holder-specific links.

- in_progress — Sole migration executor assigned exact holder instrument references after T106. Preserve independent vault authorization and the audited download path.

- in_review — PR #188 at e76650b. Hosted run 49492667270 passed. Fresh independent review assigned.

- changes_requested — Round 1 blocked on banned and soft-deleted audit readers and a concurrent posting that makes an instrument ambiguous.

- changes_requested — Fix 1 assigned. Restrict audit reads to currently verified active admins and test the second posting race with no success audit. Keep changes in the unmerged T108 migration and its tests and docs.

- in_review — PR #188 at b2148d0. Hosted run 49496369720 passed. Round 2 assigned to check active admin audit access and concurrent posting ambiguity with synthetic approved journal entries.

- in_review — APPROVE. Hosted run 49496369720 passed. Active admin audit checks passed. Concurrent posting that reuses an instrument as consent now denies confirmation without a success audit.

- done — PR #188 squash-merged at d0c7ad8. Active admin audit checks passed. Concurrent posting that reuses an instrument as consent now denies confirmation without a success audit.
