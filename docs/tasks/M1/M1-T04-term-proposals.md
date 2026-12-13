# M1-T04 Source-bound extraction suggestions and model validation

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T04-term-proposals |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | REC-5, REC-6 |
| Security-sensitive | yes |

## Goal

Create an offline extraction module that can draft terms or validate the output of an injected model without giving it any authority.

## Scope

apps/worker/src/documents/proposals*.ts and directly related tests and docs. No index, manifests, imports from provider SDKs, network, SQL or routing. Use existing workspace validation or explicit runtime validation if dependencies are absent. Coordinate any necessary worker validation dependency with the orchestrator.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use numbered pages of text as input. Extract candidate parties, dates, money strings and key terms from representative fictional signed documents. Return typed suggestions anchored to the exact quote, page and half-open UTF-16 range. Keep amounts exact and dates unambiguous. Handle missing, duplicate and malformed matches.
- [ ] Validate all injected outputs against source pages and an allowed field set. Reject fabricated spans, unexpected keys or unsupported fields. Never let a model choose a tenant, permission, identifier or action. No automatic confirmation or storage.
- [ ] Mock all model interactions. Include adversarial instructions embedded in text, repeated values, Unicode, ambiguous terms, empty documents and resource bounds. Document the worker contract for integration.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 4

The prior fix limit led to the T29 split and independent approval. I reviewed the integrated proposal reader and intervening changes to the scalar module, tests and documentation. The response reader still lets the native JSON decoder collapse duplicate keys before the strict schema sees them. The day and month patterns also treat a wrapped period differently from a wrapped number. Keep the integrated branch and address both findings without reopening unrelated formats.

- [ ] Accept only an unambiguous bounded JSON proposal array. Reject duplicate decoded member names at every object level, including escaped aliases. Preserve legal whitespace, string escapes, arbitrary property order, repeated keys across different objects, and documented deduplication of separate proposals. Keep work bounded and safe on malformed or deeply nested input. Omit raw response values and parser errors. Apply existing strict schemas and source checks. Test all cases with both response entry points.
- [ ] Recognize existing dotted day and month tokens when the period is separated by any supported folded separator in a range counterpart. Test both directions, mirror cases, ordinal prose, exact spans and maximum-size pages. Keep all approved T29 controls and document the limits.

## Log

- todo — Ready for assignment.

- in_progress — Executor assigned the worker proposal module. Scope clarification for SECURITY.md section 5: may add the existing pinned Zod dependency to apps/worker/package.json and regenerate pnpm-lock.yaml. No provider calls.

- in_review — PR #24 at cb2d84c. Fresh security reviewer assigned for trusted source validation and model boundary. The task includes 47 isolated test cases.

- changes_requested — Round 1. Reject incomplete monetary expressions including signs, scaled amounts and ranges. First fix executor assigned.

- in_review — PR #24 at 13cdc8c. Fresh reviewer assigned to recheck monetary context for both suggestion paths.

- changes_requested — Round 2. Second fix executor assigned to distinguish wrapped ranges, invisible separators and unrelated bullets in amounts and dates. CI run 49043314735 passed on the prior fix.

- in_review — PR #24 at a40df84. Fresh reviewer assigned after the second fix. Review range endpoints and the original offsets in all three entry points.

- changes_requested — After two fixes I reviewed the full proposal diff. The grammar can still truncate money across lines and mistake a numbered paragraph for a range. Split out scalar interpretation into T29 on this task branch. Keep PR #24 unmerged until independent combined approval.

- in_review — PR #24 at da16c2c. Fresh independent review of the full integration after M1-T29.

- in_review — PR #24 at 855ac5d. Integrated reviewed milestone dependencies, retaining the T34 signing pin alongside Zod. Fresh fourth review assigned for the combined proposal and citation diff.

- in_review — Hosted run 49113897745 passed units and database checks, then stopped on the disposable gateway logging check before authenticated tests. Retrying the failed job with the guard intact.

- in_review — Hosted run 49113897745 passed on retry at 855ac5d, including the disposable gateway logging guard and browser flows. Fresh combined review in progress.

- changes_requested — After independent T29 approval, combined review found duplicate JSON keys and wrapped periods. I reviewed the integrated changes. Rewrite the response reader and fix the dotted date boundary on PR #24. Executor assigned. Hosted run 49113897745 passed on retry.

- in_review — PR #24 at dc4b3d1. Fifth review assigned for combined validation, including duplicate JSON member names and folded dotted dates. The executor passed 1,498 tests.

- in_review — APPROVE. Hosted run 49120663615 passed. 1,498 unit tests passed. The combined review included 192 mirrored dotted-date cases, exact decimal strings and duplicate JSON key denials.

- done — PR #24 squash-merged. Draft extraction and the injected adapter enforce exact source spans. No proposal is a confirmed value. T50 can validate stored payloads.
