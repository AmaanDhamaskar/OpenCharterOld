# M3-T61 Validate structured output schemas before OpenAI dispatch

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T61-openai-schemas |
| Base | milestone/M3 |
| Depends on | T19 |
| Requirements | AG-1, AG-7, INT-7 |
| Security-sensitive | yes |

## Goal

Avoid spending a reserved call on a structured reply the OpenAI dialect or our bounded decoder cannot support.

## Scope

Internal packages/agent/src/models/openai modules, mocked tests and docs/agent-openai.md. Both native and compatible routes. No registry, shared transport or external calls.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Check current official structured output constraints. Document a conservative supported subset. Validate the final wire schema, including strict nested objects, keyword types and values, non-finite literals, unsupported tuples and unknown nodes. Reject schemas outside the subset before reservation or network activity. Preserve the original Zod validation and exact usage handling.
- [ ] Match the depth limit to the provider and local wrapping decoder. Mock the deepest supported success and first denial, both routes, nested unsupported nodes and invalid keyword values. Denied preparations perform no DNS, HTTP or model invocation. Exercise nested arrays and nullable fields used by the assistant.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T20 review prompted a check of T19. Its strict object check alone permits unsupported nested schemas and depths beyond the output decoder.

- in_progress — Validate native and compatible OpenAI schema limits in the internal adapter, including final values and nesting.

- in_review — PR #272 at a01fdf1. Hosted run 49697300498 passed. Independent review assigned. Verify documented keyword, depth and size checks for both OpenAI routes before dispatch.

- changes_requested — Round 1 on PR #272. Reject malformed Unicode and impossible array and numeric constraints before reservation.

- changes_requested — Fix 1 assigned at a01fdf1. Restrict the shared OpenAI schema subset and prove denial before dispatch on both routes for each reported case.

- in_review — PR #272 at 4b9d870. Hosted run 49702452687 passed. Independent review assigned. Round 2 covers Unicode, array size and exact numeric constraints before reservation and dispatch on both routes.

- in_review — APPROVE. Hosted run 49702452687 passed. Round 2 approved. OpenAI and compatible routes reject malformed Unicode, impossible required response sizes and incompatible numeric bounds before reservation.

- done — PR #272 squash-merged at af1e595. Round 2 approved. OpenAI and compatible routes reject malformed Unicode, impossible required response sizes and incompatible numeric bounds before reservation.
