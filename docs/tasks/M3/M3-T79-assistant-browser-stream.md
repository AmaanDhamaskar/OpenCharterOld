# M3-T79 Project private assistant events for the browser

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T79-assistant-browser-stream |
| Base | milestone/M3 |
| Depends on | T39 |
| Requirements | AG-1, AG-2, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Give the panel and the authenticated web route a shared public stream contract that keeps the private request and run binding on the server.

## Scope

apps/web/lib/agent/stream, targeted tests, docs/assistant-browser-stream.md and only the narrow Core event schema export needed to reuse T39 validation. No HTTP route or UI changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept only validated, authorized T39 events on the server. Pass through only necessary progress, result, draft, proposal and authorized citation fields. Omit the private request and authority binding, secrets, internal diagnostics and executable navigation targets. Document the trusted context required to project events, including the T41 final access check. Use exact typed evidence and preserve incomplete results and explicit confirmation requirements.
- [ ] Validate the bounded browser stream independently, including event order, sequence, terminal state, UTF-8, size, malformed JSON and cancellation. No final result until clean completion. Share existing codecs and strict schemas wherever possible. Keep browser code free of private imports and privileged inputs.
- [ ] Exercise each supported final kind, invalid or mixed frames, forged locators, sparse UTF-16 citations, hostile text, truncated and duplicate responses, cancellation, byte limits and denial without data. Give T41 and T42 a tested streaming contract independent of the outer route and panel.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The private T39 binding contains grant and session context the panel does not need. Share a separately validated browser projection between T41 and T42.

- in_progress — Use the T39 codec to build the bounded browser stream. Keep the authority binding private. T41 and T42 will use the result.

- in_review — PR #302 at ae1006f. Hosted run 51543895066 passed. Independent review assigned. Round 1 covers the T39 event schema extraction, authorization callback, stream integrity and private field exclusion.

- in_review — APPROVE. Hosted run 51543895066 passed. Round 1 approved. Projected events omit private authority and require clean EOF and final authorization. T42 should exercise cancellation while an already buffered final frame awaits EOF.

- done — PR #302 squash-merged at 27ba26c. Round 1 approved. Projected events omit private authority and require clean EOF and final authorization. T42 should exercise cancellation while an already buffered final frame awaits EOF.
