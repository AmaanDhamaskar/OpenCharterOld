# M1-T56 Reach every invitation and membership in access settings

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T56-access-pagination |
| Base | milestone/M1 |
| Depends on | M0-T07, T32 |
| Requirements | ROLE-1, ROLE-3 |
| Security-sensitive | yes |

## Goal

The T54 roster review led me to check the M0 access page. Both its membership RPC and invitations query request an unpaged list. At the Data API cap, an admin can lose the UI path to revoke older invitations and members outside the first page.

## Scope

The existing settings/access/[companyId] page and its local helpers, unit tests and existing authenticated access browser spec. No new auth flows, schema, role changes, shell edits, shared fixture or Playwright config changes. Preserve all existing approval checks.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide bounded and navigable server-side pages for members and invitations. Use explicit stable ordering and a deterministic tie breaker. Do not assume an unbounded Data API response. Keep company, session and admin authorization on every request, including direct paged links. Do not place emails, names or secrets in URLs. Preserve exact timestamps with UTC preference.
- [ ] Preserve all existing invitation, access and revocation flows and allow each actionable row to be reached on later pages. Use accessible keyboard navigation, empty and error states. Do not weaken the existing confirmation, approval or actor checks.
- [ ] Test data beyond one page, including ties, the last page, invalid cursors, a current admin outside the visible membership page, wrong company and loss of authority. Cover actual paged navigation and revocation on the disposable browser stack with synthetic fixtures only.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Access page navigation

Members are ordered by membership ID. Invitations are ordered newest first by creation time and then
invitation ID. Each section displays 20 rows and can advance or go back independently. The server
fills a page with bounded cursor queries if the Data API returns fewer rows than requested. Links
carry only the route's company ID and validated positions made from row IDs, direction and, for
invitations, a UTC creation timestamp with microsecond precision. Invalid or empty later pages link
back to the first page. Page results reflect current data, so a membership revoked between requests
can leave an older page link empty.

Access edits and revocations return to the current lists. Sending an invitation returns to the first
invitation page so it can show the new invitation. Every page requires a verified session and company
admin membership. The database enforces authorization on the roster, invitations and existing
approval procedures. The page checks the actor's current role again after reading the lists.

The `members` and `invitations` query parameters are navigation state. The database API, configuration,
dependency versions and licensing are unchanged.

## Log

- todo — Queue after the current vault browser work. Fix truncation in the admin view found while checking the T54 owner selection issue.

- in_progress — Executor assigned the isolated access page, helpers and existing auth spec only. T55 keeps vault and Playwright discovery. Serialize browser tests behind current work. The T54 membership cursor passed with a 97-row API cap.

- in_review — PR #66 at 0185f5b. Fresh independent review assigned.

- changes_requested — Round 1 found that paging did not reliably move keyboard focus to the new list. Queue heading focus and Tab-order tests for both lists at the next executor opening.

- changes_requested — First fix assigned for focus after forward and backward paging. Verify keyboard traversal into newly displayed controls in both lists.

- in_review — PR #66 at 2748943. Round 2 assigned to verify focus on forward and backward navigation. The executor’s first Auth run timed out on an existing revocation notice and passed on retry.

- in_review — PR #66 at 82a9f0e. Integrated the milestone’s task folder move to unblock GitHub CI. The same nine application and test files and 18 added task documentation lines were verified unchanged. Round 2 continues.

- in_review — APPROVE. Hosted run 49141806985 passed. Round 2 independently verified 1,084 unit and 48 browser checks and the integrated task relocation. Queue the merge behind T47 or T67 so the milestone push uses protected callback handling.

- done — PR #66 squash-merged. All memberships and invitations are reachable. Paging moves focus to the updated heading. T67 now protects callback traces.
