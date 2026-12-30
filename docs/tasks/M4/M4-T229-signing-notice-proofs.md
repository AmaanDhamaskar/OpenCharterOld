# M4-T229 Bind document and consent requests to the exact verified notice

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T229-signing-notice-proofs |
| Base | milestone/M4 |
| Depends on | T13, T16, T77, T79, T116, T120, T155, T189, T192, T206, T222 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Give the verified guest fresh command proofs for the next authorized operations without reusing the open-notice proof or exposing internal identifiers.

## Scope

Private TypeScript and tests in packages/signing/src/guest-proofs/ and private guest notice modules plus docs/signing-guest-notice.md. Reuse T13, T155 and T189 with existing keys and version rules. No public exports, changes to original session credentials, dependencies, database, broker or UI changes, release of any document or effect.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Prepare from an exact T189 verified open-notice request, its independently locked T206 state, a fresh worker notice operation identifier and the same authenticated inputs as T222. Bind the exact review commitment and approved expiry, recipient assignment, verified flow, tab, purpose, authority lifetime, notice operation, ordered recipient permissions, command and applicable document ordinal and version. Keep all internal IDs private. Derive the allowed operations from checked state only.
- [ ] Use fresh independent T120 command proofs for each assigned preview, permitted download and a separate signer-only electronic consent action. Use the existing keyed verifier construction with distinct contexts. Never issue a download proof for preview-only, a consent proof for a viewer or a signature proof at this stage. Keep logout and session lifetimes unchanged. Return only frozen bounded keyed verifiers to the audit writer and keep the matching fresh command secrets in discardable one-use worker custody for the original committed response. Document exact shapes including how the service locates the matching disclosure receipt without browser-selected receipt IDs.
- [ ] Verify the exact current session cookie and tab and appropriate command proof against the original committed verifier and freshly checked assignment and notice scope. Fail closed on mismatches, changed authority, replay of a consumed handoff, abort or strict expiry. Require independent T206-style live authorization and an effect-specific committed audit before any actual release. Test both signing modes and the secure-send profile, partially overlapping grants, ordinal and purpose substitutions, altered review, crossed notices and sessions, rotation, masking, cancellation, mutation and no private diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Issue command-specific proofs with the notice so the next actions cannot reuse its open-notice authorization.

- in_progress — Bind fresh proofs to T222 grants and T189 verified state. Retain the T120 separation of commands and the original deadlines.

- in_review — PR #624 at 9686dfa. Hosted run 52809255025 passed. Independent review assigned. Check fresh proof separation, exact private scope, one-time handoff and recipient-specific permissions.

- in_review — APPROVE. Round 1 on PR #624. Round 1 approved. One private response carries the separate reviewed preview, download and consent proofs. Subsequent operations require independent authorization.

- done — PR #624 squash-merged at afae1ab. Round 1 approved. One private response carries the separate reviewed preview, download and consent proofs. Subsequent operations require independent authorization.
