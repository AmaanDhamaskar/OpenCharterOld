# M4-T230 Admit exact preview, download and electronic consent requests

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T230-signing-disclosed-requests |
| Base | milestone/M4 |
| Depends on | T120, T154, T166, T189, T192, T222, T229 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Admit a single verified guest command for a disclosed document or explicit acceptance of the reviewed electronic consent notice.

## Scope

Private modules and tests in packages/signing/src/guest-browser/ and docs/signing-disclosed-requests.md. Preserve T192, T166 and T120 and existing request contracts. No UI, public exports, worker changes, dependency additions, runtime activation, audit, release or effect.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Extend the private fixed command allowlist for POST /signing/guest/preview, /signing/guest/download and /signing/guest/consent. Enforce the same transport, headers, exact flow cookie, tab and command proof, length and framing checks as T192. No fallbacks between commands or stages. Keep responses and diagnostics free of private inputs.
- [ ] For document requests require compact ordered JSON with only flowId and a positive decimal integer ordinal within the T229 bounds. For consent require only flowId, the exact supported consent version and literal accepted true. Pin the command from the path. Carry only a frozen minimal handoff for the worker's T229 authentication and separate live authority and committed audit. Document exact wire examples, the distinct release route and the need to confirm the actual signature separately.
- [ ] Run accepted handoffs against genuine synthetic T229 proofs. Cover viewer and signer separation, preview-only, document and proof substitutions, false and missing acceptance, malformed and duplicate fields, unsafe ordinals, session and pending ambiguity, private failure handling and unchanged earlier routes. Assert no authority from admission alone.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Admit only the specific proof-bearing requests selected after a committed notice.

- in_progress — Admit one exact disclosed document or electronic consent request for subsequent live T229 worker checks.

- in_review — PR #629 at 502df1a. Hosted run 52836230965 passed. Independent review assigned. Verify exact requests, proof separation and unchanged earlier pending and verified routes.

- in_review — APPROVE. Round 1 on PR #629. Round 1 approved. The three new proof-bearing POST routes admit exact T229 requests. Effects still require live authorization and commit.

- done — PR #629 squash-merged at 8f7ca6b. Round 1 approved. The three new proof-bearing POST routes admit exact T229 requests. Effects still require live authorization and commit.

- done — Updated the command count and linked the disclosed requests in the browser guide after round 1 review.
