# M2-T143 Verify sign-out before switching vault test accounts

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T143-vault-session-transition |
| Base | milestone/M2 |
| Depends on | T39 |
| Requirements | REC-3, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Make the existing multi-role vault test verify the completed account transition before signing in as a different role.

## Scope

Only the Legal and Compliance role-switching case in apps/web/e2e/vault.spec.ts. No change to production, test fixtures, timeouts or CI. Record the test synchronization rationale in the PR.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Inspect the scoped vault test failure in PR #232 job 152645085846. Verify the completed sign-out redirect at both transitions before submitting the next account. Preserve all real sign-in, privilege, denial and document assertions. No sleeps, skips, retries or clearing cookies to bypass sign-out.
- [ ] Run the actual browser case in the complete hosted suite. Verify all three role sessions reach the expected document views and denial paths.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — PR #232 review timed out submitting the member sign-in at vault.spec.ts:297. Two sign-out buttons in this case start a server action and the next navigation currently races its redirect.

- in_progress — Assigned the two scoped-vault sign-out redirects in the three-account browser test. Retain all privilege and denial assertions.

- in_review — PR #236 at a197c80. Hosted run 49578001754 passed. Independent review assigned for sign-out synchronization and the three role sessions.

- in_review — APPROVE. Hosted run 49578001754 passed. Both real sign-out redirects verified before switching accounts. All three vault role and denial checks passed twice.

- done — PR #236 squash-merged at f246237. Both real sign-out redirects verified before switching accounts. All three vault role and denial checks passed twice.
