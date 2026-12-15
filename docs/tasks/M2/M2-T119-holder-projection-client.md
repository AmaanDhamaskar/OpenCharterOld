# M2-T119 Bind web holder reads to the current self-mapping

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T119-holder-projection-client |
| Base | milestone/M2 |
| Depends on | T38, T57, T94, T107 |
| Requirements | EQ-7, EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T39 a server-only client for the private T107 holder position response without requiring broad Equity scope.

## Scope

New apps/web/lib/equity holder projection client, existing web worker transport reuse if required, tests and docs/holder-projection-client.md. Extend the private T107 response in holder-replay/reader.ts and projection.ts, their tests and docs/holder-transport.md to bind the confirmed mapping and stakeholder row UUIDs. No changes to SQL, document authorization, UI, posting, arithmetic or public packages.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the verified signed-in workspace identity, exact grant and current T94 self-mapping. Preserve the original bearer and T57 transport protections. Accept only the bounded T107 response for this stakeholder and exact cutoff with the documented position shapes, using exact strings. Reject extra fields and inconsistent bindings. Recheck authority, session and self-mapping after the worker read. Never require or fetch the broader ledger, and never treat a projection as document authority.
- [ ] Exercise holder-only and admin self-reads, absent, swapped or revoked mapping or grant, wrong stakeholder, foreign session, malformed, excessive or incomplete responses, redirects, cancellation, safe failures and transport protections. Demonstrate that no caller-selected stakeholder or private credentials reach the browser. Document T39 usage and independent document checks.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate the T107 web client and validation from T39 mapping controls, document delivery and holder pages.

- in_progress — Assigned the web client for T107 positions. Bind both sides of the read to the same verified session, grant and T94 self-mapping.

- in_progress — Scope extended. T94 returns a database row UUID and T107 returned only the OCF ID. Require both confirmed mapping and stakeholder row UUIDs in the private response. Compare to T94 on the server. T96 remains authoritative for the OCF ID. Keep the binding out of the browser.

- in_review — PR #194 at 9067b6f. Hosted run 49500649707 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49500649707 passed. Confirmed same holder binding on both sides of the private read, exact position quantities and removal of private IDs before release.

- done — PR #194 squash-merged at fc9a5b6. Confirmed same holder binding on both sides of the private read, exact position quantities and removal of private IDs before release.
