# M4-T235 Confirm the guest's electronic consent on the original exchange

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T235-signing-consent-worker |
| Base | milestone/M4 |
| Depends on | T113, T189, T208, T225, T229, T230, T231, T233, T234 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-5, SIG-7 |
| Security-sensitive | yes |

## Goal

Commit the explicit electronic consent from the admitted guest request under current authority and report only its verified outcome.

## Scope

Private TypeScript and synthetic tests under packages/signing/src/guest-browser/ and packages/signing/src/guest-verification/ plus docs/signing-electronic-consent.md. Follow T225 custody and the real T234 contract. No public exports, production activation, document release, signature proof issuance, browser or database changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume the T230 affirmative request once. Check its exact T229 proof under T233 against the independently read committed disclosure and original session. Match the current live authority, T79 review, T231 verified history, stage and ordered assigned documents to T234. Require the precise electronic consent version and acceptance and the exact journal transition. Keep the service's proof, signature and document permissions separate.
- [ ] Use T113 original connection, commit tag and idle checks through a strict deadline and cancellation. Return only the exact minimal private no-store acknowledgement after verified original commit. Fail closed on lost, stale or crossed results. Never release cookies, credentials, identifiers or document bytes. No automatic retry. Retire temporary state on all paths.
- [ ] Exercise actual synthetic authenticated requests, both signing modes and viewer denial, stale and missing notices, private failures, bad proof, crossed scopes, expiry, rollback, commit uncertainty and teardown. Document what remains for the separate signer confirmation, live authorization and database integration.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Acknowledge only confirmed consent and keep the final signing action separate.

- in_progress — Use T230, T229 and T234 to confirm only the original committed consent. Check the signer-specific pending consent and preserve the deferred deadline check.

- in_review — PR #640 at fcc57d8. Hosted run 52891349386 passed. Independent review assigned. Verify original admission, authenticated disclosure prefix, exact T234 signer and consent journal transition, deadlines and acknowledgement custody.

- in_review — APPROVE. Round 1 on PR #640. Round 1 approved. Verified the exact committed T234 transition and private one-use acknowledgement. Live adapter and separate signature action remain gated.

- done — PR #640 squash-merged at 99ffb78. Round 1 approved. Verified the exact committed T234 transition and private one-use acknowledgement. Live adapter and separate signature action remain gated.
