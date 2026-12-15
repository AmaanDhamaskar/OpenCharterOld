# M2-T116 Recheck active accounts under the Equity write locks

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T116-active-equity-decisions |
| Base | milestone/M2 |
| Depends on | T22, T23, T24, T81, T88, T115, T122 |
| Requirements | EQ-1, EQ-4, EQ-5, EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Keep authority valid while a proposal, human decision, posting or holder assignment waits behind another operation. A stale token or earlier worker verification must never authorize a new effect for an inactive account.

## Scope

One migration following T115, rollback-only SQL and concurrent tests, docs/equity-active-sessions.md. Reuse existing Auth checks and locks. No applied migration edits, changes to existing decisions, data deletion, privilege expansion or new posting route.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Recheck the relevant live accounts with appropriate locks for T22 proposal creation, T88 approval, T23 commit and T81 mapping decisions. Preserve existing lock ordering, exact grants, human approval and atomic posting. Block active bans, soft deletion and anonymous accounts even when supplied claims and membership are unchanged. Require an eligible recipient when assigning. Keep revocation of a disabled recipient possible for a verified active admin. Do not invalidate history or replay effects.
- [ ] Test denials and successful transactions with exact grants, including a ban or soft deletion that commits while waiting, expiry of the ban, disabled recipients, prior approvals and no partial writes or success audits on failure. Exercise actual RPCs and the isolated concurrency runner. Keep all existing role and approval tests intact.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Checking only before a company lock cannot catch account changes during the wait. T115 covers read access.

- todo — Use migration 03600 after T122. Verify live accounts after acquiring the company lock and before each decision or posting, including blocked concurrent calls.

- in_progress — Sole migration executor assigned 03600 after T122. Cover T22, T88, T23 and T81 with real role and concurrency tests. Preserve approved receipt recovery.

- in_review — PR #202 at 48ae16c. Hosted run 49507425932 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49507425932 passed. Migration 03600 verified active accounts under the company lock for proposals, decisions, posting and mapping. In-flight bans and soft deletions blocked writes without success audits.

- done — PR #202 squash-merged at 959370c. Migration 03600 verified active accounts under the company lock for proposals, decisions, posting and mapping. In-flight bans and soft deletions blocked writes without success audits.
