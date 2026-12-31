# M4-T243 Capture electronic consent from the disclosed signer screen

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T243-signing-consent-ui |
| Base | milestone/M4 |
| Depends on | T191, T205, T222, T227, T230, T235 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Let the verified signer explicitly accept the displayed electronic consent terms and see the confirmed outcome before signing.

## Scope

Extend packages/signing/src/guest-shell/, intercepted synthetic HTTPS tests under apps/web/e2e/ and docs/signing-guest-shell.md. Follow docs/DESIGN.md and T227. No production traffic, persistent data, field submission, signature, service or migration changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the current signer-only disclosure, visible versioned affirmation and separate deliberate action. Bind the exact T230 consent POST to the originating tab, T229 proof, T191 deadline and active session. Do not infer acceptance from opening the notice, viewing a document, filling a field, entering the code or an incidental key press. No viewer action or default acceptance.
- [ ] Announce pending and confirmed consent separately from signing. Accept only the bounded T235 acknowledgement for this exchange. Preserve logout and remaining document permissions as applicable. Prevent retry on ambiguity, overlapping actions, stale or duplicate response and reuse after visibility loss, expiry, navigation or teardown. Show generic help without private data.
- [ ] Exercise both signing modes and viewer denial with synthetic intercepted flows, mobile and keyboard activation, failures, crossed and delayed responses, restoration and logout. Verify private state stays out of URLs, browser storage and captures. Preserve production no-store. Document the separate display and confirmation checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Require a distinct affirmative action for electronic consent.

- in_progress — Require explicit consent on the disclosed signer screen. Exercise mobile, keyboard and interrupted responses using the exact T235 acknowledgement. Preserve logout and separate confirmation.

- in_review — PR #645 at 0d248b8. Hosted run 52920330868 passed. Independent review assigned. Explicit consent after disclosure, distinct from signing, with exact reply and retirement tests.

- in_review — APPROVE. Round 1 on PR #645. Round 1 approved. Electronic consent requires the original verified signer tab, exact acknowledgement and fresh action. Browser privacy and lifecycle checks passed.

- done — PR #645 squash-merged at 68f5bd2. Round 1 approved. Electronic consent requires the original verified signer tab, exact acknowledgement and fresh action. Browser privacy and lifecycle checks passed.
