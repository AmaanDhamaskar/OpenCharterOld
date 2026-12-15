# M2-T29 Show and decide exact Equity posting requests

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T29-posting-review |
| Base | milestone/M2 |
| Depends on | T22, T25, T26, T28, T57, T60, T67, T69, T73, T78, T80, T126, T127 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, EQ-8, ROLE-3 |
| Security-sensitive | yes |

## Goal

Present reviewable immutable posting proposals with approval or rejection by a current administrator.

## Scope

Equity review pages, web server actions, review request helpers and targeted browser tests only. No changes to the core approval or database policy.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Show proposed changes, affected IDs, evidence and exceptions, prior revision, proposer and consequences before confirmation. Expose explicit approval or rejection only to authorized admins. Recheck session, company, role, request, digest and revision at decision and execution. Recover ambiguous outcomes by reading authoritative receipts. Do not submit on navigation or prefetch.
- [ ] Test scoped member proposals, admin approval, rejection, stale revision, lost acknowledgement, changed access, cross-company denial and keyboard navigation against disposable Supabase. No secrets, payloads or personal information in URLs, error details or traces.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T22, T25, T26, T28.

- todo — Use the T57 server-only client with matching T56 request and receipt identities.

- todo — Use shared verified proposal and receipt contracts. Independently verify the current grant for each read or decision.

- todo — Build on T67 for scoped review and recovery and T69 for authoritative effects. Never trust a browser-supplied summary.

- todo — Use the same verified T73 evidence and T69 effects as the worker, with explicit review of missing corporate consent.

- todo — Use T78 for the decision and posting handoff. Require explicit review of T69 effects, keep recovery separate from confirmation and verify via real browser tests.

- todo — Use the verified T80 grant and revision for T67 and the T73 review snapshot.

- todo — Use T126 for read-only historical posting status and T67 for the decision. Keep unconfirmed results distinct. Require a separate explicit action and fresh checks for any further execution.

- todo — Render the verified T127 review. Bind explicit confirmation to its exact identity and summary in trusted server code. Use T78 for decisions and T67 and T126 for separate read-only recovery.

- in_progress — Assigned /equity/review for explicit T127 review, T78 decision and read-only T67 and T126 recovery. Cover the live T28 paths in dedicated browser tests. T35 owns the shared dashboard link.

- in_review — PR #210 at 3954ba0. Hosted run 49525605245 passed. Fresh independent review assigned.

- changes_requested — Round 1 found a broken back link for a user without the Equity workspace.

- changes_requested — Fix 1 assigned on 3954ba0. Align denial navigation with the active workspace view and cover a user with no Equity scope.

- in_review — PR #210 at 8d7bdc3. Hosted run 49528495364 passed. Fresh round 2 review assigned for the scoped and unscoped denial navigation and exact decision binding.

- in_review — APPROVE. Hosted run 49528495364 passed. Round 2 verified authorized navigation, explicit decisions, exact proposal and revision binding and read-only receipt recovery after a lost response.

- done — PR #210 squash-merged at 3b11dbd. Round 2 verified authorized navigation, explicit decisions, exact proposal and revision binding and read-only receipt recovery after a lost response.
