# M4-T190 Deliver the verified guest cookie only on the original confirmed response

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T190-signing-verify-reply |
| Base | milestone/M4 |
| Depends on | T113, T120, T155, T166, T167, T176, T189 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Define the broker's single response for code verification, with a new browser session after a confirmed success or a fresh code-entry bundle after a confirmed eligible denial.

## Scope

Internal TypeScript and synthetic tests in packages/signing/src/guest-verification/ and docs/signing-verified-flow.md. Use the private T166 verify handoff, T176 code-entry shape and T189 proof projection. Keep the worker behind an injected private interface. No listener, SQL, comparison, new settings, real login, guest shell changes, protected resource, resend, network or public API.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind a single private verification invocation to the original request, flow and challenge and the worker's exact operation and committed outcome. Validate the closed result with independent request correlation, trusted time and cancellation. No retry. For a confirmed original success alone, set the named T120 HttpOnly, Secure, SameSite=Strict, host-only session cookie on the guest path with downward-rounded lifetime and clear the exact pending cookie. Return only the flow selector and fresh T189 browser proofs. Keep the session bearer out of the body.
- [ ] Only a confirmed original denial with an eligible current challenge may return a fresh code-entry bundle for the same challenge. No cookie on that reply. Drop late or crossed replies, historical recovery, lost confirmation, exhaustion, malformed results and all other failures with the same generic unavailable response. Preserve T167 and T176 response limits, no-store and referrer protections. Clear transient material and abort the worker at the earliest deadline.
- [ ] Test exact cookie fields and expiry, denial rotation, fixed error bodies, duplicate and conflicting outcomes, no invocation after cancellation, stale or late replies, hidden receipt details and no proof or cookie release after uncertainty. Exercise the real T166 and T189 shapes with synthetic fixtures and no private diagnostics. Document the browser wire format, required T113 and T112 checks and remaining transaction and deployment gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bound the browser-visible reply and require positive evidence of an original committed result.

- in_progress — Deliver the T189 session cookie and fresh proofs only on the original confirmed verification reply.

- in_review — PR #581 at 23f4d5c. Hosted run 52558393628 passed. Independent review assigned. Check T189 reply correlation, proof rotation and expiry.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #581. Original transaction, success credentials and full denial proof bundle need independent confirmation.

- changes_requested — Fix 1 assigned at 23f4d5c. Bind the checked transaction and full response to committed evidence. Keep all credentials, verifiers and secrets within their assigned custody.

- in_review — PR #581 at 25b2df7. Hosted run 52566351616 passed. Independent review assigned. Round 2 checks the original transaction and full response against the worker confirmation.

- in_review — APPROVE. Round 2 on PR #581. Round 2 approved. Require original transaction and independently confirmed full result before the verification reply.

- done — PR #581 squash-merged at cf36087. Round 2 approved. Require original transaction and independently confirmed full result before the verification reply.
