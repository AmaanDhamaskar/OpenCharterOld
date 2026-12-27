# M4-T20 Separate sealed sources, renditions and candidates

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T20-sealed-resource-bindings |
| Base | milestone/M4 |
| Depends on | T08, T11 |
| Requirements | SIG-4, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Prevent a sealed candidate, normalized rendition or original from being opened as a different type of file, even when someone accidentally reuses an artifact identifier.

## Scope

Internal packages/signing/src/sealed/ and related tests, docs/signing-sealed-resources.md and decision 0036. Consume T08 and T11. No changes to existing ciphertext interpretation, public exports, production transport, app or server keys.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind separate purposes for the original, normalized review rendition, field submission, frozen candidate and released final file. Supply authorized immutable context outside ciphertext. Keep tenant, revision, resource and exact finalization bindings unambiguous. Preserve compatibility with the accepted profile for earlier purposes. Prevent aliasing and downgrade.
- [ ] Apply the smaller of the documented PDF and payload limits before expensive work. Require fresh immutable artifact IDs. Document exactly which bindings require later authenticated metadata and receipt checks. No shared content key for restricted evidence or private submissions. Retain the earlier primitive for compatibility. The new shared PDF path must exclude private submission purposes. T30 handles the independent signer secret.
- [ ] Verify independent wrapping and recovery, all cross-purpose denials with coincident IDs, revision changes, changed authorization contexts, malformed inputs, wrong keys, upper bounds and unchanged recovery of existing profile 1 data. No new dependencies or sensitive failure output.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind candidate and review artifact categories after the sealed profile is reconciled.

- todo — Keep shared PDF handling separate from T30 private submissions. Preserve the older primitive without exposing private data through it.

- in_progress — Bind each sealed PDF purpose and exact revision to a distinct authorized context. Keep private submissions out of the shared key scope. Propose decision 0036.

- in_review — PR #438 at 20d7408. Hosted run 52035275833 passed. Independent review assigned. Verify independent shared PDF purposes, authenticated contexts, limits and compatibility with profile 1.

- in_review — APPROVE. Hosted run 52035275833 passed. Round 1 approved. Profile 2 binds shared PDF resources to one purpose, review and slot. Align limits with T29 in integration.

- done — PR #438 squash-merged at 882db37. Round 1 approved. Profile 2 binds shared PDF resources to one purpose, review and slot. Align limits with T29 in integration.
