# M2-T72 Verify admin queue pages and historical decision receipts

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T72-review-metadata |
| Base | milestone/M2 |
| Depends on | T22, T48, T56, T71 |
| Requirements | EQ-1, EQ-2, EQ-4, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give T60 and T67 shared, strictly validated summaries, cursors and decision receipts. A recovered decision does not itself authorize execution.

## Scope

New internal packages/equity review metadata and tests, its Zod dependency and lockfile, docs/equity-review-data.md. No package exports, browser entry, network, SQL or changes to T71. T60 owns the two full representations and server entry.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T71 and strict Zod checks for T48 pending summary pages, T22 decision results and T48 historical recovery. Bind verified actor, company, exact grant and expected revision. Check count, page size, cursor order with full microseconds and UUID ties, identity, intent and source. Bind each decision to the intended choice, exact proposal, review digest and grant. Supply reusable internal schemas and matching helpers for T60. Never authorize execution or log input.
- [ ] Test synthetic PostgreSQL results including same-time pages, empty and final pages, wrong cursor, duplicate requests, changed actor or grant, stale revision, mismatched decision or digest, malformed and truncated fields, oversize inputs, and a recovered rejection. Use workspace Zod pin and verify licences.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T22, T48, T56, T71.

- in_progress — Executor assigned exact administration queue and decision metadata checks with the T71 decoder. Keep summary and receipt verification separate from authority to execute.

- in_review — PR #139 at 761444b. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49322663181 passed. Licence, microsecond and UUID ordering, exact receipt binding and strict schema composition checks passed.

- done — PR #139 squash-merged. Admin queue and historical receipt checks approved in round 1. T60 owns the full payloads and server export.
