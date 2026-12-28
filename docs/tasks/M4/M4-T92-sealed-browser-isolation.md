# M4-T92 Design the isolated browser frame and private message flow

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T92-sealed-browser-isolation |
| Base | milestone/M4 |
| Depends on | T11, T20, T30, T61, T90 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Specify a testable security boundary between the authenticated application, sealed browser PDF jobs and browser-held keys.

## Scope

Only docs/signing-browser-isolation.md and proposed decision 0063. Verify the actual Next CSP, app shell, signing modules, T90 findings, ADR 0028 and ADR 0033. No relaxed headers, uploads, app changes or dependency changes. For round 1 finding 4, a temporary .github/workflows/m4-t92-browser.yml on the existing task PR may probe the pinned browser using synthetic loopback HTTPS and a disposable browser trust store. Use a bounded read-only job limited to this task PR, existing pinned actions, no secrets, no persistent keys or trace data and only fixed test results. Keep TLS and browser security checks enabled. Link the research commit, job and result in the docs and remove the workflow before review.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Choose a concrete way to bootstrap an opaque-origin sandbox and fresh native parser and renderer workers from pinned local assets on a secure origin. Verify support in the pinned browser and cite primary documentation for CSP inheritance, worker and transfer rules. Cover bootstrap verification, script and worker restrictions, trusted parent origins, connection and navigation denial, credential isolation, cleanup and fallback refusal. Keep application code, secrets, raw private values of others and session access outside the frame.
- [ ] Specify a closed versioned message contract and job lifecycle including a fresh challenge, port and source checks, exact job, slot and review binding, transfer ownership, independent evidence and size, time and cancellation bounds. Discard late, partial, duplicated or crossed results. Keep approved mark display and accessible values scoped. Distinguish the PDF bytes needed by the job from the keys and protected transport retained by the parent.
- [ ] Map the browser isolation matrix to reproducible Playwright tests in the actual packaged build. Include denial of connections and unauthorized origins, wrong or absent acknowledgements, renderer failure, memory bounds, no fallback drawing or data transfer before startup, cleanup on every path and a synthetic end-to-end positive control. Specify tasks in implementation order.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Resolve opaque origin, native worker and CSP constraints before browser integration.

- in_progress — Specify sealed frame and native worker isolation with the T90 and T91 pins and T109 same-origin deployment contract.

- in_review — PR #498 at 1384b76. Hosted run 52189444639 passed. Independent review assigned. Check browser isolation, port and worker identity, review and slot binding, cancellation and deployment qualification.

- changes_requested — Round 1 on PR #498. Separate draft, review, assembly and export. Require actual display for confirmation and prove the browser primitives together.

- changes_requested — Fix 1 assigned at 1384b76. Correct both documents and verify the combined browser profile in isolation.

- changes_requested — Fix 1 assigned. Verify the combined browser profile in a temporary task-only job. Document draft-to-review bindings, actual display gates and separate assembly and export evidence.

- in_review — PR #498 at 058733b. Hosted run 52195430709 passed. Independent review assigned. Round 2 checks the classic worker and secure frame design, display authorization, preview and issuance evidence.

- changes_requested — Round 2 on PR #498. Require a checked and displayed current field preview before individual signature.

- changes_requested — Fix 2 assigned at 058733b. Bind the guest's current marks and draft version to the exact normalized rendition. Invalidate display on edit and test unreadable marks.

- in_review — PR #498 at 0e4d741. Hosted run 52199766633 passed. Independent review assigned. Round 3 checks the current guest draft preview and edit invalidation before individual signature.

- in_review — APPROVE. Hosted run 52199766633 passed. Round 3 approved. Isolated HTTPS probe passed with native classic workers and secure frame Web Crypto. Require fresh display on every edit. Keep packaged release disabled pending qualification.

- done — PR #498 squash-merged at 0697189. Round 3 approved. Isolated HTTPS probe passed with native classic workers and secure frame Web Crypto. Require fresh display on every edit. Keep packaged release disabled pending qualification.
