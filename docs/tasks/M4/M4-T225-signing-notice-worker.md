# M4-T225 Release the verified notice only after the original audit commits

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T225-signing-notice-worker |
| Base | milestone/M4 |
| Depends on | T113, T120, T189, T192, T206, T208, T222, T224, T229, T231 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Complete the verified guest open-notice request from the T192 handoff through the original T224 audit and a private no-store response.

## Scope

Private TypeScript and synthetic tests in packages/signing/src/guest-browser/ and packages/signing/src/guest-verification/ plus docs/signing-guest-notice.md. Use the actual T222 builder, T208 custody and T224 transaction contract. No public exports, migration, new dependencies, runtime activation, protected document delivery or acceptance effects.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Consume each admitted open-notice handoff once. Verify the exact T13 cookie and T189 proofs on the T206 locked projection. Match fresh authority, independent review, assignments and T231 verified journal history to T224. Build the verified T222 notice and bind the same scope through finish. Preserve T113 physical transaction, commit tag and idle readiness checks under the original exchange deadline.
- [ ] Respond only on the confirmed original request with bounded, closed T222 display data and a separate private T229 bundle of fresh next-command proofs and private response headers. No cookies, documents, changes to session credentials or proof echoes. Bind the T229 holder to the exact committed T224 audit and discard on every failure. Confirm fresh proof release only to the original exchange. Clarify that Zod retains its MIT licence in the T222 guide. A failed or uncertain outcome gives the same fixed unavailable response. Revoke pending work on cancellation, stale authority, crossed response, expiry, rollback or retry. Release private custody on every path.
- [ ] Test genuine synthetic commands for both purposes and both signing modes, incorrect proof, session, review or audit, mismatched commit, lost response and late abort. Verify exact output and no private data in diagnostics. Document the remaining deployment, integration and browser checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind the reviewed display to a single T192 request and committed disclosure audit.

- todo — Deliver fresh T229 command proofs separately from the display after the original confirmed audit.

- todo — Verify T231 history before the notice audit. Return fresh T229 command proofs separately from the display.

- in_progress — Use the T224 contract with independent T231 progress, T229 proofs and the original verified transaction. Return the notice only after confirmed commit.

- in_review — PR #634 at f106ac0. Hosted run 52860937376 passed. Independent review assigned. Confirm original T224 commit and fresh T231 authority before the notice and T229 proofs leave worker custody. Invitation lease timeout passed on rerun.

- in_review — APPROVE. Round 1 on PR #634. Round 1 approved. Original audit, fresh authority and journal checks precede private notice release. T247 tracks the invitation suite timeout.

- done — PR #634 squash-merged at d6dffc4. Round 1 approved. Original audit, fresh authority and journal checks precede private notice release. T247 tracks the invitation suite timeout.
