# M2-T94 Verify holder assignments and revocations on the web server

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T94-holder-mapping-client |
| Base | milestone/M2 |
| Depends on | T81, T84, T88 |
| Requirements | EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T39 a dedicated server-only adapter for T81 holder lookup and explicit admin decisions. T38 authorizes the actual holdings separately.

## Scope

New apps/web/lib/equity/holder-mapping modules, tests and docs/holder-mapping-client.md only. Reuse verified session and caller-scoped helpers. No UI, route, direct ledger or document read, new privileges, shared API changes or SQL.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the current verified non-anonymous session, workspace and exact grant for T81 reads and commands. Holders can read only their own assignment without needing general Equity access. Require an authenticated administrator for another recipient, and explicit human confirmation of the exact action, recipient, both grants, stakeholder row, prior mapping and revision for any decision. Preserve timestamps and revision exactly. Bind a single authenticated POST to those inputs. Confirm the resulting state in a separate authorized read. Return uncertain on ambiguous outcomes without automatic retries.
- [ ] Validate inputs and complete responses, including realistic scalar and null cases. Bound time and bytes, support cancellation, forbid redirects and caching, and keep credentials and personal information out of URLs, errors and logs. Never use a mapping as a bearer credential or as permission to deliver holdings or documents.
- [ ] Exercise assignment and revocation, holder and admin self-lookup, cross-company denial, anonymous and stale sessions, replaced grants and mappings, unverified recipient revocation, mismatched or rolled-back receipts, malformed data and uncertain confirmation. Document T39's confirmation and T38's final authority checks.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate T81 web calls from T39 UI and T38 projection authorization.

- in_progress — Executor assigned T81 caller-scoped reads and explicit admin decisions. Require separate confirmation and a fresh authority check. No ledger or document delivery.

- in_review — PR #167 at 7afbd35. Hosted run 49462968163 passed. Fresh independent review assigned.

- changes_requested — A simultaneous matching revocation can mask rollback of the exact decision. Require the committed T81 audit identity.

- changes_requested — Fix 1 assigned. Check the exact durable T81 audit via the same caller and company before final state confirmation. Use only tenant and opaque audit selectors. Keep personal details out of URLs.

- in_review — PR #167 at f9bf2ea. Hosted run 49465031438 passed. Round 2 assigned for durable audit and concurrent revocation.

- changes_requested — The audit read can serialize the same instant in a different timezone from T81.

- changes_requested — Fix 2 assigned for the UTC preference and exact microsecond confirmation with non-UTC defaults. Preserve the committed audit and mapping checks.

- in_review — PR #167 at 3f2ba1a. Hosted run 49467004828 passed. Round 3 assigned for UTC receipt and audit verification.

- in_review — APPROVE. Hosted run 49467004828 passed. Round 3 confirmed exact durable audit checks and UTC handling under simulated non-UTC defaults. T39 must bind explicit confirmation to the displayed snapshot.

- done — PR #167 squash-merged at f77a4a2. Round 3 confirmed exact durable audit checks and UTC handling under simulated non-UTC defaults. T39 must bind explicit confirmation to the displayed snapshot.
