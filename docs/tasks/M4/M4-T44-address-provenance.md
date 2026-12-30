# M4-T44 Select signing address evidence from the trusted ingress

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T44-address-provenance |
| Base | milestone/M4 |
| Depends on | T15, T43, T109 |
| Requirements | SIG-3, SIG-5, SIG-7, ROLE-5 |
| Security-sensitive | yes |

## Goal

Let a trusted server distinguish a direct peer, a verified proxy observation and unavailable address evidence for a signing action.

## Scope

Internal Node-only module and tests under packages/signing/src/ and docs/signing-ingress.md. Reuse the ADR 0035 projection and mailbox privacy conventions. No new exports, runtime configuration, middleware, persistent data, analytics, proxy implementation or network calls.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Apply the first-ingress, authenticated broker and private worker boundaries from docs/signing-deployment.md. Document and implement a narrow contract for independently authenticated transport observations. A direct connection uses only the actual peer. A configured trusted ingress must be authenticated independently and replace inbound forwarding values with one observed bare address. Ignore untrusted forwarded claims. Represent absent, ambiguous, unauthenticated or unsupported observations as unavailable with a null address. Document how deployments without verified peer information, including platform requests without a trusted ingress, use the unavailable path.
- [ ] Use strict bounded validation. Emit only the T15 signing-evidence projection with exact provenance. Keep headers, IPs and metadata out of diagnostics. No guest, model or analytics fields can establish proxy authority. Respect both signing modes, the pre-consent notice, restricted access audits and retention requirements.
- [ ] Exercise direct and trusted proxy controls with IPv4 and IPv6, forged claims, duplicate or combined headers, invalid and oversize values, port or zone suffixes and missing information. Show round trips through the existing protected metadata helper with synthetic values.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Choose signing evidence independently from optional viewer tracking.

- todo — Bind evidence to the first trusted ingress under T109 and preserve T43 unavailability.

- in_progress — Implement the T109 address provenance contract and exercise protected metadata round trips for signing evidence.

- in_review — PR #613 at a58dde5. Hosted run 52736366908 passed. Independent review assigned. Check trusted transport provenance, strict bare addresses and private metadata handling.

- in_review — APPROVE. Round 1 on PR #613. Round 1 approved. Select the trusted observed address or unavailable and protect it under T15. T109 deployment qualification remains open.

- done — PR #613 squash-merged at daa47d1. Round 1 approved. Select the trusted observed address or unavailable and protect it under T15. T109 deployment qualification remains open.
