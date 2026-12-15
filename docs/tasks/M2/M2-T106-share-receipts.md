# M2-T106 Verify scenario share requests and decisions after commit

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T106-share-receipts |
| Base | milestone/M2 |
| Depends on | T04, T43, T88, T102 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T45 a way to check the exact committed state after a T43 request, approval or revocation, including a lost response. T43 alone authorizes opening a share.

## Scope

One new scoped migration after T43, rollback-only authorization tests, docs/scenario-receipts.md. Reuse the T43 tables and authorization helpers. No new tables, share decisions, approval paths, recipient data access, workspace permissions or UI.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide a narrow, audited authenticated read by company and exact request UUID for the requesting owner under the current original grant or a current verified admin. Bind to explicit actor grant and session. Include exact request scope and historical decision identity and time for separate confirmation of each action. Never return scenario inputs or ledger contents. Distinguish historical approval from effective access. Check expiry, permanent revocation and all live grants before reporting eligibility. Never grant access from a receipt.
- [ ] Use fresh company-scoped reads with T43 lock ordering. Preserve revocation visibility for authorized management even after expiry or a recipient change. Reject foreign, replaced and stale caller grants. Require successful auditing with no private contents. Cover every role and tenant, ambiguous and repeated reads, same-ID cross-tenant fixtures, request-only state, approval, stale parties, expiry, revocation, audit failure, no new decisions and an unchanged ledger.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T43 returns a UUID on approval and no body on revocation. A separate read allows T45 to verify the exact committed decision without resubmitting.

- in_progress — Sole migration executor assigned audited share decision recovery without access to scenario contents.

- in_review — PR #184 at 7ddcab9. Hosted run 49487402022 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49487402022 passed. Round 1 verified exact decision history and current eligibility separately. Each authorized receipt read requires a committed audit. Keep PostgREST in commit-only mode.

- done — PR #184 squash-merged at 9b4f62a. Round 1 verified exact decision history and current eligibility separately. Each authorized receipt read requires a committed audit. Keep PostgREST in commit-only mode.
