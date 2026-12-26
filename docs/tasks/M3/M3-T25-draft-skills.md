# M3-T25 Prepare evidence-bound drafts and simulation proposals

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T25-draft-skills |
| Base | milestone/M3 |
| Depends on | T02, T05, T12 |
| Requirements | AG-2, AG-6, EQ-14, EQ-16 |
| Security-sensitive | yes |

## Goal

Offer reversible drafts for an internal record summary and the financing-question handoff.

## Scope

Internal packages/agent/src/skills/drafts modules and docs/agent-drafts.md. Consume typed verified facts and the M2 proposal contract. No sending, persistence, simulation execution, new arithmetic or approval.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Construct a clearly labelled internal template draft with citations and explicit gaps. Provide a bounded financing proposal from confirmed user text using the M2 supported input semantics. Keep model output separate from calculated facts and never accept resource or company identifiers, executable requests, invented sources or legal directions.
- [ ] Test missing and changed facts, hostile model results, malformed financing terms, ambiguous pool inputs, prompt injection, disabled models and lack of grant. Require user confirmation in the later simulator integration. Verify no effectful callback exists.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Add the first draft skills without expanding permissions.

- in_progress — Use the verified ledger and vault evidence shapes. Keep the draft and financing proposal inert, bounded and tied to confirmed input.

- in_review — PR #268 at f77b253. Hosted run 49688928992 passed. Independent review assigned. Verify exact task authority for each source, proposal semantics, citations and confirmation.

- changes_requested — Round 1 on PR #268. A single task can include evidence authorized by a different task in the same workspace.

- changes_requested — Fix 1 assigned at f77b253. Require the active issued grant on each source. Keep denied evidence out of drafts, mark gaps and test both directions of cross-task access.

- changes_requested — Executor resumed on PR #268 at 5d1c88b after the workspace interruption. Verify hosted checks before independent review.

- in_review — PR #268 at 5d1c88b. Hosted run 49691862014 passed. Independent review assigned. Round 2 verifies exact grant checks for each source and cross-task denials in the same workspace.

- in_review — APPROVE. Hosted run 49691862014 passed. Round 2 approved. Each draft source requires the active task grant. Financing stays within confirmed terms and requires confirmation before calculation.

- done — PR #268 squash-merged at 17ff6c4. Round 2 approved. Each draft source requires the active task grant. Financing stays within confirmed terms and requires confirmation before calculation.
