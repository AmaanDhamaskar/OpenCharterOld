# M3-T42 Build an accessible streaming assistant panel

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T42-assistant-panel |
| Base | milestone/M3 |
| Depends on | T39, T79, T86 |
| Requirements | AG-1, AG-2, AG-5, AG-9 |
| Security-sensitive | yes |

## Goal

Render verified progress, grounded answers, draft labels, evidence, interruptions and failures.

## Scope

apps/web/components/agent, tests and docs/agent-panel.md. Standalone controlled panel with injected transport. No shared shell changes.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Match DESIGN.md and shared components. Provide explicit workspace and question controls, bounded stream handling, accessible status, keyboard focus, cancellation, retry and reduced-motion behavior. Show incomplete information clearly. Use typed trusted links for citations, plain untrusted text and deliberate confirmation for proposals. No approval or execution from chat.
- [ ] Test supported and compact layouts, hostile content, stale sessions, cancellation and interleaved responses, missing citations, malformed output, draft labels, focus and status announcements. Clear data on identity or context changes.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Build panel behavior separately from shared navigation.

- todo — Also depends on M3-T79. The private T39 binding contains grant and session context the panel does not need. Share a separately validated browser projection between T41 and T42.

- todo — Also depends on M3-T86. Use T86 for final rendering. Include a deterministic test cancelling after the decoder has buffered a final frame while waiting for EOF, as suggested by the T79 reviewer. Keep live context and focus checks in T42.

- in_progress — Use T79 and T86 with injected transport for the explicit workspace, T39 command and optional Compliance selection. Test cancellation while waiting for EOF, stale contexts, accessible controls and focus. T43 owns shell and navigation.

- in_review — PR #342 at 2fb8f80. Hosted run 51673348913 passed. Independent review assigned. Round 1 verifies selection, confirmation, T79 cancellation before EOF, context changes, accessibility and retry behavior.

- changes_requested — Round 1 on PR #342. Match T39 question lengths and explain invalid input accessibly. Identify the exact obligation and evidence version in closure confirmation.

- changes_requested — Fix 1 assigned at 2fb8f80. Check each T39 task limit and test supplementary characters, validation errors and duplicate labels. Show the captured IDs and revision. Document how T43 handles a T41 denial before streaming.

- in_review — PR #342 at 06801ce. Hosted run 51678064267 passed. Independent review assigned. Round 2 checks T39 character limits and input feedback, exact closure targets and guidance for T43 via T119.

- in_review — APPROVE. Hosted run 51678064267 passed. Round 2 approved. Panel tests cover question limits, cancellation while awaiting EOF, identity changes and exact proposal confirmation. T119 handles T41 denial pairs.

- done — PR #342 squash-merged at 1aed77f. Round 2 approved. Panel tests cover question limits, cancellation while awaiting EOF, identity changes and exact proposal confirmation. T119 handles T41 denial pairs.
