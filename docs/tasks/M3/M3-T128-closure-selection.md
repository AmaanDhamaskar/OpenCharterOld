# M3-T128 Select exact Compliance evidence and propose a closure

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T128-closure-selection |
| Base | milestone/M3 |
| Depends on | T41, T42, T43, T91, T115, T119 |
| Requirements | AG-5, AG-6, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Let an authorized user deliberately submit an exact closure request in the authenticated workspace before a separate inbox review.

## Scope

apps/web Compliance and assistant proposal controls and their scoped selection helpers, focused tests, browser coverage and docs/assistant.md. No inbox decision controls, poller activation, workflow changes or new permission paths.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use authorized open manual obligations and eligible nonprivileged Compliance evidence. Present the exact displayed revision, evidence document and version and proposed effect. Require explicit selection and submission. Reuse the checked T41/T119 path and existing production worker. Never derive selections from document or model text.
- [ ] Handle stale and unavailable resources, expired or changed grants, pending, cancellation, navigation and uncertain responses. Never report an effect or approval. Keep the selection accessible with keyboard, narrow layout and reduced motion. Provide reusable evidence selection for T45 edits.
- [ ] Demonstrate one proposal in the isolated authenticated app through the real worker. Verify a matching pending action and unchanged obligation. Cover role or workspace denial and stale submissions. Leave the decision and execution walkthrough to T45.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate the proposer's selection from administrator review and execution.

- in_progress — Connect deliberate closure selection to the checked production broker. Leave separate review and execution to T45.

- in_progress — Resumed PR #366 at cce6111 after interruption. Standard CI now runs the closure walkthrough. Run 51751846724 returned accepted and pending_action as T40 specifies. Check the exact closure steps separately from four-event read streams.

- in_review — PR #366 at c0cd5a0. Hosted run 51755300812 passed. Independent review assigned. Production worker walkthrough passed, including stale selections, changed grants and pending proposal without effect.

- changes_requested — Round 1 on PR #366. Confirmation can cross a changed session or grant at registration. Recovery advice risks duplicate proposals.

- changes_requested — Fix 1 assigned at c0cd5a0. Bind the confirmed command and authority through the broker. Keep interrupted outcomes uncertain, with accurate guidance and regressions.

- in_review — PR #366 at 8a63276. Hosted run 51760112804 passed. Independent review assigned. Round 2 checks single-use confirmation, changed authority after preflight, interruption and recovery warnings.

- changes_requested — Round 2 on PR #366. An omitted document ID can reserve a slot for an invalid confirmation. Record the cryptographic decisions.

- changes_requested — Fix 2 assigned at 8a63276. Require both canonical evidence IDs before lookup, test omissions and document the confirmation design in ADR 0023 and the broker guide.

- in_review — PR #366 at 08dbeea. Hosted run 51765095227 passed. Independent review assigned. Round 3 verifies both IDs before lookup and records the confirmation lifecycle in decision 0023.

- in_review — APPROVE. Hosted run 51765095227 passed. Round 3 approved. One confirmed proposal left the obligation open. Changed grants, stale evidence and interrupted requests were covered.

- done — PR #366 squash-merged at a812b27. Round 3 approved. One confirmed proposal left the obligation open. Changed grants, stale evidence and interrupted requests were covered.
