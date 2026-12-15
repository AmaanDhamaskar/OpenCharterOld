# M2-T127 Bind pending proposals to their verified effects for administrator review

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T127-posting-review-preview |
| Base | milestone/M2 |
| Depends on | T60, T67, T69, T73, T78, T80, T115, T122 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, EQ-8, ROLE-3 |
| Security-sensitive | yes |

## Goal

Assemble the authoritative review material and immutable proposal identity for T29. Review the same effects the worker validates using T69, including every evidence exception.

## Scope

New server-only helpers and tests in apps/web/lib/equity, narrow reuse of ledger-read.ts if needed, docs/posting-review-preview.md. Do not edit T67 review modules, T78 decision modules, transport, SQL, worker, UI or package code.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Read the pending page at the current verified admin grant and exact revision and support bounded continuation. On selection resolve the full matching T67 pending detail. Bind T69 review to the complete T80 ledger and T73 posted evidence for that same company, actor, grant and head. Expose server-only review effects including exact objects, source versions, consent gaps, checks and consequences. Recheck the current bearer, workspace, authority and pending state before release. Keep the small confirmed identity and verified summary for T78 separate from display data. No writes or browser authority.
- [ ] Exercise initial and later ledgers, exact evidence and missing consents, changed proposal or head, revoked or replaced grants, workspace or caller switch, forged summaries, cancellation, and failed replay. Use real T69 effects and check the tested handoff to T29. Require fixed diagnostics and document safe confirmation and pagination.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate authoritative server reads and effect validation from T29 interface, confirmation and browser tests.

- in_progress — Assigned exact server-only pending proposal and T69 verified effects. T126 owns the review transport. Keep T127 independent.

- in_review — PR #207 at bed726a. Hosted run 49514476418 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49514476418 passed. Confirmed exact transfer of 9,007,199,254,740,993 shares, full T69 effects and T78 confirmation binding. Preview helpers recheck pending state and authority without writing.

- done — PR #207 squash-merged at aca0d04. Confirmed exact transfer of 9,007,199,254,740,993 shares, full T69 effects and T78 confirmation binding. Preview helpers recheck pending state and authority without writing.
