# M4-T176 Issue one code in the worker and release only committed tab proofs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T176-signing-redeem-issuance |
| Base | milestone/M4 |
| Depends on | T13, T87, T88, T98, T113, T120, T155, T161, T162, T163, T166, T167, T172 |
| Requirements | SIG-2, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Complete T172's in-transaction continuation using the real T13 and T155 helpers. Bind issuance, code custody and the code-entry reply to one operation.

## Scope

Private Node helpers and tests in packages/signing/src/guest-redemption/ and docs/signing-redeem-admission.md. Use the T172 admission and narrow checked interfaces for T163 and commit. No public API, new dependencies, browser shell, network, driver activation, live mailbox or SMTP.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Start with the actual worker admission, one owned operation and one bounded transaction. Require successful independent live authority, stage, contact, source and release checks against the pinned scope before issuance. Fail closed if any check is absent or stale. Bind internal operation, issuance command, challenge, service principal, worker, custody and deadlines. Only the worker derives the T13 code and its verifier using the prepared expiry. Only the exact T163 issue call receives the continuation and verifier. Hold the raw code privately.
- [ ] Check every returned challenge and bundle fact against the admitted operation and clocks, including millisecond precision and all live windows. Use T155 issueCodeEntry with the database stamps and same proof state. Submit only the required durable projection to T163 finish. Require exact successful command evidence and T113 commit confirmation on this transaction before releasing any result. Make abortion, completion and custody handoff single use. Honor cancellation and strict deadlines through every await. Keep uncertain commits closed and specify the exact original-worker recovery required for any later effect.
- [ ] Return only the fixed T120 code-entry tab projection under T167 response privacy, with the exact flow and challenge selectors and fresh command proofs. No Set-Cookie, delivery claim, invitation, worker identifier, code or durable verifier. Keep the live code in separate volatile custody gated on the later confirmed T174 marker and current authority. This task must never open a send path. Drop references on failure, timeout or disposal.
- [ ] Test actual T166 inputs and T172 worker through issue and finish for signer and viewer. Verify the T13 code binding within a synthetic private holder and T155 command round trips without exposing credentials in output or failed assertions. Cover crossed IDs, malformed results, delayed waits, expired authority, refusal before issue, rollback, missing finish, lost commit, disposal and repeat calls. Document exact production adapter obligations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Carry the checked redemption through one confirmed issuance and private reply.

- in_progress — Use T172 admission through the exact T163 transaction. Release only confirmed code-entry proofs and keep delivery disabled.

- in_review — PR #567 at 0d977f9. Hosted run 52480405568 passed. Independent review assigned. Review custody expiry, T163 integration and confirmed tab reply. CMS 52480405585 passed.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #567. Abort active work at earlier deadlines. Keep proofs out of failing assertions.

- changes_requested — Fix 1 assigned at 0d977f9. Prove the earliest applicable deadline cancels pending work without manual abort and compare all potentially sensitive completion results before asserting.

- in_review — PR #567 at 0263758. Hosted run 52487036997 passed. Independent review assigned. Round 2 checks cancellation during pending calls and data-free denials. CMS 52487036959 passed.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #567. The disposal timer can outlast a shortened deadline after commit.

- changes_requested — Fix 2 assigned at 0263758. Keep a separate monotonic code disposal deadline shortened by later trusted clock samples. Test shortening on confirmed commit and no extension.

- in_review — PR #567 at 4a04f50. Hosted run 52493135840 passed. Independent review assigned. Round 3 verifies earlier code disposal after commit. CMS 52493135700 passed.

- in_review — APPROVE. Round 3 on PR #567. Round 3 approved. Confirmed replies omit cookies, pending work cancels and clock samples can only shorten code retention. T174 still gates dispatch.

- done — PR #567 squash-merged at c844d46. Round 3 approved. Confirmed replies omit cookies, pending work cancels and clock samples can only shorten code retention. T174 still gates dispatch.
