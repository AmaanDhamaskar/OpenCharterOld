# M4-T192 Admit the verified guest notice and logout requests

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T192-signing-guest-session-commands |
| Base | milestone/M4 |
| Depends on | T13, T109, T120, T154, T166, T189 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Hand off only the exact authenticated-ingress observation for the first two T189 session commands. Keep the session and pending lanes unambiguous.

## Scope

Private Node modules and tests in packages/signing/src/guest-browser/ and docs/signing-browser-requests.md. Reuse T154 and T166. No shell or worker changes, public API, listener, SQL, session authority, grants, access, revocation or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Extend the fixed admission gate for POST /signing/guest/open-notice and distinguish verified logout at POST /signing/guest/logout from the existing pending logout. Require compact canonical JSON containing only flowId for either session command. Preserve every existing pending shape and ensure no session operation can be interpreted as a pending one or vice versa. Never try a different command or stage after a denial.
- [ ] Snapshot once and enforce T154 and T166 origin, header, framing, credential and body limits including split cookie fields. Require the exact flow's sole canonical T13 gs1 cookie, tab and command proofs. Fail closed on ambiguity for the selected flow. Retain parallel-tab behavior for other flows. Produce only a frozen route command and T189 request, with trusted origin and no unrelated cookie. Keep all transient inputs private. Require separate worker checks of the live session, tab and command proofs, resource authority and commit before any response.
- [ ] Exercise both commands through T189 using synthetic valid inputs and independently checked current state. Test pending and session confusion, body aliases, duplicate fields, parallel cookies, wrong command proof or tab, origin and transport failures, input mutation and fixed errors. Distinguish broker syntax from worker verification. Document the exact request spelling, authenticated handoff and outstanding deployment checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Extend T166 admission for the two initial T189 session commands.

- in_progress — Admit only the exact verified-session open-notice and logout requests without changing pending flow behavior.

- in_review — PR #585 at 6a26bb1. Hosted run 52595253394 passed. Independent review assigned. Check exact stage selection, split cookies and both verified commands through T189.

- in_review — APPROVE. Round 1 on PR #585. Round 1 approved. The exact guest body selects the stage and only the matching credential passes to the worker.

- done — PR #585 squash-merged at f566e67. Round 1 approved. The exact guest body selects the stage and only the matching credential passes to the worker.
