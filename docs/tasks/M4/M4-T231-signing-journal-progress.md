# M4-T231 Reconcile committed signer receipts with the authenticated journal

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T231-signing-journal-progress |
| Base | milestone/M4 |
| Depends on | T06, T10, T32, T79, T116, T222 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-7, SIG-8, SIG-9 |
| Security-sensitive | yes |

## Goal

Check recipient progress against an independently authenticated journal checkpoint before using that history for disclosure, signing or completion.

## Scope

Private TypeScript and synthetic tests under packages/signing/src/ and docs/signing-stages.md. Use the existing T06 event verifier, T79 and T116. Keep T222, T229 and existing exports stable. No schema changes, production wiring, new dependencies, credentials or decryption.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Take an independently loaded checkpoint for the exact company and envelope, the complete ordered T10 event chain as of that checkpoint, and the independently loaded selected review, commitment and T116 receipt projection. Verify the whole chain with T06. Match the exact journal count, review, receipt evidence, assignment and sequence for every signed event in that review and its earlier consent. Require one-to-one coverage even if the presented T116 projection omits signatures. Keep pending consents for unsigned assignments distinct. Preserve legitimate unrelated and historical events without counting them as progress.
- [ ] Derive the stage using the same verified review and checked T116 history. Return only immutable, bounded private facts needed to match the checkpoint, stage and the verified consent and signature references and times. Support both signing modes, serial and parallel routing, and viewer-only history. Require a separate trusted source of checkpoint and receipt authenticity and live authority. Reject wrong tenants, altered events, reordered or truncated journals, surplus and duplicate receipts, unsupported scope, malformed data and mutation with a fixed error.
- [ ] Test a genuine two-director chain, interleaved events, missing and crossed evidence, unsigned pending consent, prior review, viewer-only and partial progress, matching and stale checkpoint, and a changed stored event with unchanged checkpoint. Document how T224 and T225 authenticate the snapshot separately from the effect and how the completion certificate preserves a checkpoint after later exports.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Account for every committed signature when verifying progress and bind the result to the trusted chain.

- in_progress — Reconcile the exact T116 progress and prior consents with the independent T06 checkpoint and full T10 event chain.

- in_review — PR #627 at d93f2e9. Hosted run 52828886597 passed. Independent review assigned. Check T06 and T116 reconciliation on the same authenticated checkpoint with both signing modes and viewer-only history.

- in_review — APPROVE. Round 1 on PR #627. Round 1 approved. T06 verifies the complete chain to the independent checkpoint. Every selected signature must match its exact T116 receipt pair.

- done — PR #627 squash-merged at 686f82f. Round 1 approved. T06 verifies the complete chain to the independent checkpoint. Every selected signature must match its exact T116 receipt pair.
