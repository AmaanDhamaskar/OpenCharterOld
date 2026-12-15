# M2-T142 Recheck private Equity views on browser history restoration

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T142-equity-history |
| Base | milestone/M2 |
| Depends on | T35, T39, T136 |
| Requirements | EQ-9, EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Prevent browser history from showing an earlier user's cap table or holder positions after access is revoked or the session changes. T136 covers shared scenarios and T44 owns its private library.

## Scope

Focused history handling at the web app layout or Equity and holdings route boundaries, dedicated browser tests, docs/equity-history.md. Do not alter permissions, the UI shell navigation, data APIs, T44 or T136 files, or any ledger writes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Exercise Back and Forward with a populated Equity dashboard and My holdings in the real browser, including Next router navigation where available and return from another document. Cover continued access, loss of scope or holder mapping and changed account. Verify that a fresh authorized read occurs before any restored sensitive page displays. Include a delayed or denied read and prevent stale content on restoration.
- [ ] Use the narrowest viable change. Preserve working navigation, keyboard access, explicitly confirmed proposals and existing T136 history and audit behavior. No re-submission of actions or sensitive URLs, no reload loops, no additional privilege or speculative reads. Document history handling, limitations and verification.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — The T44 review and T136 tests show that Next can restore private results after revocation. The dashboard and individual holdings also send sensitive server-rendered results. Verify these paths before navigation integration.

- in_progress — Assigned focused browser history checks on the dashboard and holder view after scope, account or mapping changes. Keep T136 and the T44 library separate and preserve their existing tests.

- in_review — PR #234 at b5bde6e. Hosted run 49578186588 passed. Independent review assigned to recheck scope, account changes, company selection and holder mapping on Back and Forward.

- changes_requested — Round 1 requests committed query and UTC cutoff checks, keyboard fragment navigation and proof of a persisted document restore.

- changes_requested — Fix 1 assigned on PR #234 at b5bde6e. Keep security and cache directives intact. Cover date and fragment changes and exercise the actual persisted pageshow path.

- in_review — PR #234 at 09d99a0. Hosted run 49593246252 passed. Round 2 assigned after Chromium verified an actual persisted restore during a delayed authorized read. Check history queries, fragments, UTC rollover and current session access.

- changes_requested — Review 2 found an authorization gap on history jumps between identical URLs and a missing fragment target after a delayed read.

- changes_requested — Fix 2 assigned on PR #234 at 09d99a0. Verify separate visits with identical URLs after scope loss. Restore keyboard focus and scroll to evidence only after the new authorized result renders.

- in_review — PR #234 at df641ce. Hosted run 49602376085 passed. Round 3 assigned. Check authorization on repeated URLs, late responses and restored evidence focus. Six history tests passed after reruns for a browser navigation context and the T145 startup issue.

- in_review — APPROVE. Hosted run 49602376085 passed. Round 3 approved. Dashboard and holdings now require fresh authorization on history restoration. Verified repeat URLs, late results, account changes, revoked grants, focus and a persisted restore.

- done — PR #234 squash-merged at 66a60c3. Round 3 approved. Dashboard and holdings now require fresh authorization on history restoration. Verified repeat URLs, late results, account changes, revoked grants, focus and a persisted restore.
