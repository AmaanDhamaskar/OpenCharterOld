# M4-T168 Serve the neutral guest landing and clear the invitation fragment

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T168-signing-neutral-shell |
| Base | milestone/M4 |
| Depends on | T13, T92, T109, T120, T154, T166, T167 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Build the first isolated browser surface for the dedicated broker. A scanner or page load must never cause redemption or delivery. Make an explicit action the sole path to a bounded start and initial redemption.

## Scope

Private shell renderer and local client assets under packages/signing/src/guest-shell/, docs/signing-guest-shell.md, unit tests and isolated Playwright checks under apps/web/e2e/ with playwright.config.ts test selection if needed. No Next.js route, network listener, live mailbox, activation, user-supplied script, new dependency or post-redemption authority.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Implement the exact T120 neutral GET and HEAD responses for /s and /v with T154 shell proof and fresh enforcing nonce CSP, no-store and no-referrer. Enforce canonical configured origin and exact paths. Make fragment removal the first script action before any asset or request. Store a bounded invitation only in a closure and disable the action on missing, malformed or oversized input or failed history replacement. Keep the shell self-contained and independent of workspace Auth and the app router. Respect T120 history and visibility teardown.
- [ ] Follow DESIGN.md for a polished, neutral, responsive page with a clear Send verification code button, visible focus, keyboard and touch use, reduced motion, an announced status and a single generic denial. Allow only explicit activation to start. Use the T154 and T166 literal request contracts, T167 tab reply and T120 fetch options. Issue at most one start then one redeem per activation. Discard the invitation at dispatch. Reject invalid, stale or lost replies and abort on teardown. Stop at the private boundary for the future code-entry step and never claim a code arrived.
- [ ] Exercise real browser navigation and restoration, immediate fragment removal, both families, no network effects on load, missing input, failure paths, keyboard and touch, duplicate activation and teardown using isolated synthetic HTTPS requests intercepted locally by Playwright. Suppress traces, screenshots, videos, logs and request diagnostics. Document the remaining code-entry, continuation and deployment gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Test the isolated guest landing against synthetic HTTPS responses.

- in_progress — Implement the neutral guest landing and explicit start and redeem action. Verify fragment removal, accessibility and teardown in isolated browsers.

- in_review — PR #563 at 260a7e1. Hosted run 52465687323 passed. Independent review assigned. 16 intercepted browser cases and CMS run 52465687326 passed. Independent check of both landings and lifecycle assigned.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #563. Prove same-document restoration and abort on navigation. Suppress the body on a rejected HEAD.

- changes_requested — Fix 1 assigned at 260a7e1. Test actual persisted browser restoration and abort of an in-flight request on exit, and make every rejected HEAD response bodyless.

- in_review — PR #563 at 7b8f867. Hosted run 52472779519 passed. Independent review assigned. Round 2 covers persisted restoration, navigation abort and HEAD denials. CMS 52472779593 passed.

- in_review — APPROVE. Round 2 on PR #563. Round 2 approved. Verified bodyless HEAD denials, persisted browser restoration and cancellation on navigation.

- done — PR #563 squash-merged at 41fb0f4. Round 2 approved. Verified bodyless HEAD denials, persisted browser restoration and cancellation on navigation.
