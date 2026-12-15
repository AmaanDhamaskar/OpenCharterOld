# M2-T136 Render a shared scenario for the approved recipient

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T136-shared-scenario-view |
| Base | milestone/M2 |
| Depends on | T40, T43, T118, T130 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Let an approved recipient open a read-only simulation at the historical revision without exposing a private library or allowing a forwarded link to confer authority.

## Scope

New recipient route under apps/web/app/(workspace)/equity/shared, its tests, and docs/shared-scenario-reader.md. Reuse T118, T40 and T130. No share management or simulator controls, navigation shell, SQL, harness, package API, save or posting edits.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide a signed-in read-only route using company and request UUIDs only. Document the precise relative link for T45. Check both against the workspace and T118 authorization, recompute each valid envelope on the server at its exact saved revision and render only the approved result and safe metadata. Keep raw inputs, ledger and grant on the server. Fail closed on expired, changed, unsupported or unaudited reads. Avoid prefetch, speculative disclosure, caching and sensitive diagnostics.
- [ ] Use fictional fixtures to exercise a real approved share in the authenticated browser, including exact output, no edit controls, unrelated caller, revoked access and unchanged ledger. Check malformed or conflicting identifiers, expiry, wrong company, invalid versions and the audit boundary. Keep share creation and revocation in the test fixture only. T45 covers management and end-to-end approval.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T45 has three distinct actors. Isolate the recipient disclosure path from the request and approval controls.

- in_progress — Assigned the authenticated /equity/shared recipient path using T118, T40 and T130. Exercise the delivered result and revoked or forwarded links. T45 owns all approvals and management.

- in_review — PR #226 at 7afbe8b. Hosted run 49555617095 passed. Fresh review assigned for the historical display, denial of forwarded, expired and revoked approvals, speculative requests and audit failures.

- changes_requested — Round 1 requires authorization before history restores and a forwarded-link denial for an unrelated same-company reader. Keep the recipient route unmerged.

- changes_requested — First fix assigned at 7afbe8b. Exercise browser Back after revocation from a real shell navigation and verify the separate unrelated reader. Avoid reusing shared result data from the router cache.

- in_review — PR #226 at 1b2f485. Hosted run 49560049174 passed. Round 2 assigned. Verify fresh checks before restoring a shared result, including after revocation, and denial to a separate unrelated same-company reader.

- in_review — APPROVE. Hosted run 49560049174 passed. Round 2 verified 120 closing shares at the approved historical revision, fresh audited reads on Back and denial after revocation or forwarding to an unrelated reader.

- done — PR #226 squash-merged at 1646b7a. Round 2 verified 120 closing shares at the approved historical revision, fresh audited reads on Back and denial after revocation or forwarding to an unrelated reader.
