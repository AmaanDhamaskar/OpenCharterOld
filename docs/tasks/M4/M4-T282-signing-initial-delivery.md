# M4-T282 Settle the first invitation and code through their original dispatches

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T282-signing-initial-delivery |
| Base | milestone/M4 |
| Depends on | T98, T113, T115, T117, T147, T148, T174, T175, T176, T231, T250, T280, T281 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-7, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Carry T280 and T176 private custody through one T147 or T174 dispatch, an authenticated T281 handoff and an independently checked historical outcome.

## Scope

Private modules and tests under packages/signing/src/delivery/, necessary private T176 custody integration under packages/signing/src/guest-redemption/, isolated worker integration tests under apps/worker/src/signing/ and docs/signing-initial-delivery.md. Keep the package contract private. No database changes, live email, public endpoints or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate and snapshot each outcome before attestation. Reject crossed, changing or malformed evidence and settle fixed uncertainty without forwarding that evidence. Check the attestor input in tests for both invitation and code.
- [ ] After independently confirmed uncertainty, retain a delayed T281 pre-connection denial as historical failure within the existing recovery bound even without a material transfer. Prove one invocation, no connection, receipt or provider success and no replay. Preserve the existing qualified acceptance cases.

- [ ] Match the original worker and independently checked committed issuance. Use the current T88, T87, T113 and T98 checks for the respective marker before any handoff. Verify exact current sources, contacts, authority, stage, credential and T117 roster as applicable. Resolve uncertain marker commit only on a fresh qualified connection under renewed eligibility while holding the original unused invocation. Release database locks before transport. Discard unusable custody.
- [ ] Use the one T281 handoff only for the confirmed marker and the exact protected recipient. Settle under T148 or T175 as historical evidence, including late and uncertain responses. Bind the observed kind, marker, fence and retained evidence to the journal entry and receipt. Expose success only after independent lookup under current access. Preserve T115 opaque operations. Never advance a stage, restore permission or resend on lost acknowledgement.
- [ ] Exercise genuine T280 and T176 custody and the T281 boundary using isolated synthetic adapters. Cover both purposes and signer and viewer, ambiguous commits, rollback, lost settlement, cancellation, expiry and supersession at each handoff. Verify exact invocation counts, no credentials in results, independent committed receipt checks and continued denial after revocation. Record simulated components and required integration checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify the initial invitation and code handoffs and committed observations under the original worker.

- in_progress — Join T280 invitation and T176 code custody to T281 and the independent historical settlement checks. Exercise both with synthetic adapters and isolated loopback mail.

- in_review — PR #682 at a40ac02. Hosted run 53260524489 passed. Independent review assigned. Review immutable issuance, marker commitments, isolated TLS handoff and historical receipt checks.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #682. Delivery must retain credential access internally and resolve the exact recipient independently. Cancellation, settlement and diagnostic tests need fixes.

- changes_requested — Fix 1 assigned at a40ac02. Resolve all five findings including the original code recipient, access only inside authenticated handoff, fault-contained cancellation and safe denial assertions.

- in_review — PR #682 at 337da7d. Hosted run 53267291782 passed. Independent review assigned. Round 2 checks owner-only credential access, original recipient binding, cancellation and independently confirmed uncertainty.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #682. A configured issuer still exposes the earlier handoff, and delayed terminal results can miss the settlement window.

- changes_requested — Fix 2 assigned at 337da7d. Keep one credential release path for the configured issuer. Preserve late qualified outcomes within the original T281 evidence window after independently confirmed uncertainty.

- in_review — PR #682 at 47ce7b1. Hosted run 53275039936 passed. Independent review assigned. Round 3 checks single credential release and historical acceptance after delayed terminal results.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #682. Mismatched handoff evidence reaches attestation and delayed qualified non-submission goes unrecorded.

- changes_requested — Rewrite assigned at 47ce7b1 on PR #682. Attest only verified evidence for the original dispatch. Retain delayed qualified non-submission after confirmed uncertainty. I checked the delivery result and reconciliation against the T148 and T175 observation rules. The original result reaches the attestor even when its binding fails, and delayed denial is skipped when no transfer occurred. Both SQL histories allow confirmed uncertainty followed by a definitive result. A targeted rewrite can correct both paths while preserving single delivery. Require fresh independent approval before merge.

- in_review — PR #682 at 5066bab. Hosted run 53281183907 passed. Independent review assigned. Round 4 checks qualified evidence before attestation and delayed failure history.

- in_review — APPROVE. Round 4 on PR #682. Round 4 approved. Single authenticated invitation and code delivery with independent historical settlement and late evidence. Isolated TLS, synthetic database and authority adapters.

- done — PR #682 squash-merged at 16ac936. Round 4 approved. Single authenticated invitation and code delivery with independent historical settlement and late evidence. Isolated TLS, synthetic database and authority adapters.
