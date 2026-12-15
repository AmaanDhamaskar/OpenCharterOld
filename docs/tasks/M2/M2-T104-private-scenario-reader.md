# M2-T104 Open an audited scenario against its exact ledger prefix

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T104-private-scenario-reader |
| Base | milestone/M2 |
| Depends on | T04, T66, T80, T88, T102 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T44 server code the private list, owner-bound scenario and authorized historical inputs needed for replay. Later postings must leave existing saved scenarios reproducible.

## Scope

Server-only apps/web/lib/equity private scenario reader, narrowly scoped ledger session adapter if needed, tests and docs/private-scenario-reader.md. Use T102 authenticated reads and T80. No engine code, SQL, package export changes, sharing, saves, UI or posting operations.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the original verified authenticated session and exact live T04 management grant. List bounded metadata pages and open only a specified private scenario through T102 RPCs. Strictly validate envelope framing, identity, revision, contents framing, pagination, deadline and size. Require audited normal commit mode, reject explicit rollback and ambiguous responses. T44 verifies the version-specific T40 fields before use.
- [ ] For reopen, select the exact immutable ledger prefix through the saved revision from a complete checked T80 read. Preserve continuity, order, row and byte limits, empty revision and exact integers. Fail closed on scope, bearer, grant, workspace or head changes. Recheck authority before release. Keep ledger and credentials off the client. No service credential, external redirects, caching, silent retries or sensitive diagnostics.
- [ ] Test synthetic list and reopen, unauthorized copies, other users, malformed receipts, missing or future revision, zero, stale grant, later postings, truncated data, deadline, cancellation, audit failure and session changes. Confirm no write to the ledger.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T102 stores the exact source revision. Separate authorized historical replay reads from the T44 UI and version-specific simulation checks.

- in_progress — Assigned server-only audited list and reopen reads with T80 historical prefix verification. No sharing or save operations.

- in_review — PR #180 at 32e006c. Hosted run 49482886872 passed. Fresh independent review assigned.

- changes_requested — Round 1 needs independent list tests for a rotated bearer and workspace switch during the metadata RPC.

- changes_requested — Fix 1 assigned. Assert that neither change releases private metadata even with a valid list response.

- in_review — PR #180 at a8a05e0. Hosted run 49485001227 passed. Round 2 assigned to verify list session changes, historical prefixes and audit checks.

- in_review — APPROVE. Hosted run 49485001227 passed. Round 2 verified exact historical prefixes, audited list and reopen, and metadata denial after a changed session or workspace.

- done — PR #180 squash-merged at e24f442. Round 2 verified exact historical prefixes, audited list and reopen, and metadata denial after a changed session or workspace.
