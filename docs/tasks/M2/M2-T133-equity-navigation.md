# M2-T133 Connect Equity workflows through authorized navigation

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T133-equity-navigation |
| Base | milestone/M2 |
| Depends on | T29, T30, T31, T32, T33, T34, T35, T36, T39, T41, T131, T42, T142 |
| Requirements | EQ-1, EQ-4, EQ-6, EQ-9, EQ-10, EQ-13, ROLE-3 |
| Security-sensitive | yes |

## Goal

Make each delivered Equity workflow reachable from the workspace appropriate to its user. Keep the authenticated holder path independent from company-wide Equity permissions.

## Scope

Equity dashboard and existing workspace navigation, focused route and browser tests, docs/equity-dashboard.md. No database, permission, arithmetic, proposal or delivery changes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Connect setup, OCF import and download, issuance, lifecycle changes, plans and grants, posting review, holder administration and the simulator from the dashboard with the existing permission rules. Keep related workflows grouped and avoid duplicate links. Provide a path to the individual holder route for eligible signed-in users without requiring company-wide Equity. Do not imply that a holder mapping exists before checking it.
- [ ] Do not prefetch data-sensitive destinations or put any private identifiers in navigation. Preserve server-side checks on every direct path and all existing role boundaries, including guests. Verify keyboard and mobile access, no premature data access and expected navigation for admin, scoped member, read-only and holder-only sessions using fictional data.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T35 starts before several routes have landed. Integrate their links once those routes are reviewed. T41 retains its simulator link.

- todo — Add authorized navigation to the T42 question flow and /holdings, alongside T41 and other routes. Preserve vault and timeline links for authorized users on invalid dashboard dates.

- todo — Preserve the T142 history checks on Equity and My holdings, plus T42 question access and vault and timeline links for eligible users on invalid dates.

- in_progress — Assigned final authorized navigation, including /equity/changes, T42 questions and T45 sharing access for eligible recipients. Preserve history checks, vault and timeline links and all role boundaries.

- in_review — PR #242 at 103d884. Hosted run 49621630410 passed. Independent review assigned for role-specific navigation, invalid dates, keyboard and compact layout and protection against prefetch and stale history.

- in_review — APPROVE. Hosted run 49621630410 passed. Round 1 approved. Verified compact and keyboard navigation, read-only scenario recipient access, invalid dashboard dates, history authorization and the separate My holdings path.

- done — PR #242 squash-merged at e826cc7. Round 1 approved. Verified compact and keyboard navigation, read-only scenario recipient access, invalid dashboard dates, history authorization and the separate My holdings path.
