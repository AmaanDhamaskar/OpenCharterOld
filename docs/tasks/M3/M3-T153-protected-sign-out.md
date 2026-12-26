# M3-T153 Protect shared sign-out on Agent and financing pages

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T153-protected-sign-out |
| Base | milestone/M3 |
| Depends on | T148, T149, T150, T151 |
| Requirements | AG-1, AG-2, AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Resolve finding 1 in [T150 round 1](../../reviews/tasks/M3-T150.md) for all protected pages. The shell submits a separate server action after proxy refresh.

## Scope

apps/web/app/sign-in/actions.ts signOut and a dedicated server helper under apps/web/lib/auth as necessary, focused tests and docs/agent-sign-out.md. Read the T150 routing contract. Also allowed after round 1 are a narrow sign-out routing change, the sign-out form in apps/web/app/(workspace)/workspace-shell.tsx and a dedicated POST handler and tests if needed. Leave proxy.ts unchanged if the dedicated route is already outside the matcher. No changes to the workspace layout, financing, Core, other sign-in actions or other authentication workflows.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Ensure an actual same-origin sign-out POST reaches local cleanup on refusal or timeout. Preserve request forgery protections. Reject cross-origin requests and never bypass Auth on other protected actions or pages. Test the real routing path, cookie cleanup, redirect and literal IPv6 storage key with valid suffixes and unrelated cookie controls.
- [ ] Use the verified Agent transport with the T148 monotonic deadline on protected requests including the financing question when Agent-capable. Protect logout and any Auth refresh before each dispatch and after asynchronous waits. For a server-selected offline-only question use the T151 standalone verified callback without procfs. Missing or unknown markers must never weaken protected access. Do not trust user form fields or expose cookies. Preserve ordinary sign-out and pending invitation handling.
- [ ] Keep sign-out usable on safe settings. Verify the pinned SDK logout request is accepted with a synthetic session and mock gateway. If needed adapt only the expected logout request in the private server helper. Keep the verified client's existing request restrictions. Handle failures without leaking credentials or claiming successful revocation, and avoid leaving a usable local session after a user signs out.
- [ ] Cover safe sign-out, expired-token refresh, unsafe settings and changes mid-request, timer delays, company inbox and other Agent routes, offline-only financing and standalone controls with synthetic tests. Keep the browser sign-out checks passing. Document behavior when remote revocation is unavailable.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

For round 2 the test scope includes the isolated browser or HTTP harness and a dedicated synthetic loopback gateway. Prove the real Next.js POST response clears both cookies on refusal and timeout. Preserve the proxy's ordinary route classification for ordinary workspace sign-out including localhost. Keep protected and unclassified workspace requests on verified Auth. No new unverified HTTPS dispatch based on a referrer.

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate the shared server action from T150's financing actions. Required before repeating milestone review.

- in_progress — Protect logout and refresh on all protected routes. Verify local session removal and safe failure behavior.

- in_review — PR #398 at b3472c9. Hosted run 51919442596 passed. Independent review assigned. Verify protected and ordinary sign-out, cookie expiry, diagnostics and deadline behavior. The initial PostgreSQL image preparation failure cleared on retry.

- changes_requested — Round 1 on PR #398. A proxy preflight failure can prevent local sign-out. The cookie matcher misses the IPv6 storage key.

- changes_requested — Authorize a narrow change to sign-out routing for local cleanup when the proxy cannot reach Auth. Preserve CSRF protections and every unrelated route.

- changes_requested — Fix 1 assigned at b3472c9. Address both findings. Exercise the browser request path, including refusal, timeout, cross-origin rejection and IPv6 cookie cleanup.

- changes_requested — Fix 1 in progress on #398. The workspace POST now defaults to verified Auth. Run 51925062003 stopped at the assistant panel check during pending sign-out. Verify removal in the original document and after Back.

- in_review — PR #398 at 07f7a70. Hosted run 51926655484 passed. Independent review assigned. Round 2 checks same-origin POST, verified workspace logout, cookie expiry and synchronous panel removal before navigation.

- changes_requested — Round 2 on PR #398. Restore ordinary workspace sign-out on localhost. Exercise refusal and timeout through a running Next.js server.

- changes_requested — Include a running Next.js denial and timeout check in the isolated test harness. Restore ordinary sign-out without weakening protected routes.

- changes_requested — Fix 2 assigned at 07f7a70. Fix both round 2 findings. Preserve supported ordinary Auth configuration, protected sign-out and the browser privacy test.

- changes_requested — Fix 2 at 260acff cannot start PR checks. GitHub reports a conflict in workspace-entry.ts with T152. Integrate the current milestone into the task, preserving T152 transport and the T153 path extraction, then run CI.

- changes_requested — Verified the two parents and all 13 task files at 644ac70. The routing helpers moved intact and T152's verified client is unchanged. CI started again on #398.

- in_review — PR #398 at 254b4a7. Hosted run 51932070943 passed. Independent review assigned. Round 3 checks ordinary localhost sign-out and both protected HTTP denial paths through Next.js.

- in_review — APPROVE. Hosted run 51932070943 passed. Round 3 approved. Protected sign-out clears cookies after refusal and timeout. Verified browser privacy, IPv6 cookie cleanup and ordinary localhost behavior.

- done — PR #398 squash-merged at 1886033. Round 3 approved. Protected sign-out clears cookies after refusal and timeout. Verified browser privacy, IPv6 cookie cleanup and ordinary localhost behavior.
