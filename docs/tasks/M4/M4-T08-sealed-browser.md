# M4-T08 Derive and use a sealed envelope key in the browser

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T08-sealed-browser |
| Base | milestone/M4 |
| Depends on | T01 |
| Requirements | SIG-5, SIG-4 |
| Security-sensitive | yes |

## Goal

Keep the sealed content key entirely in the sender and recipient browsers. Enable cross-browser recovery with the same out-of-band passphrase and public parameters.

## Scope

Internal browser-only modules under packages/signing/src/sealed/, tests and decision 0032. WebCrypto only. No app imports, public exports, transport, persistence, service access, UI, Node fallback, or live network.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Record and justify a supported WebCrypto password derivation profile from official current guidance, random salt, strong passphrase expectations, fresh nonces, AES-256-GCM, versioned bounds and domain separation. Derive a non-extractable key from a passphrase and immutable envelope context. Use stable canonical byte encodings. Avoid data-dependent network or storage. Define lost-passphrase behavior.
- [ ] Authenticate each document, field submission and final output with exact company, envelope, revision, resource and purpose. Reject wrong passphrase, altered metadata, changed ciphertext, cross-tenant replay, malformed inputs, excessive work factors and invalid or oversized byte views before expensive operations. Do not echo sensitive material in errors.
- [ ] Test independent contexts using platform WebCrypto, correct round trips, key non-extractability and rejection with only deployment keys. Verify no Node, worker, logging, browser storage or network dependency. The actual browser delivery and database dump tests follow in separate tasks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Implement the default-off sealed mode primitive after T01.

- in_progress — Use a non-extractable browser key. Bind sealed payloads to immutable GUIDs and revisions. Document public parameters and recovery limits in ADR 0032.

- in_review — PR #406 at 1c16b8a. Hosted run 51961416914 passed. Independent review assigned. Verify Web Crypto isolation, non-extractable keys, work limits, immutable contexts and denial with deployment keys.

- changes_requested — Round 1 on PR #406. The independent recovery fixture needs exact Unicode and whitespace coverage.

- changes_requested — Fix 1 assigned at 1c16b8a. Check both opening and sealing with unchanged surrounding whitespace, decomposed Unicode and a supplementary character against independent Web Crypto recovery.

- in_review — PR #406 at eb1a5bc. Hosted run 51965153674 passed. Independent review assigned. Round 2 checks exact UTF-8 passphrase handling in both directions.

- in_review — APPROVE. Hosted run 51965153674 passed. Round 2 approved. Verified exact Unicode recovery and non-extractable browser keys. Runtime delivery and database inspection follow.

- done — PR #406 squash-merged at d1ac93b. Round 2 approved. Verified exact Unicode recovery and non-extractable browser keys. Runtime delivery and database inspection follow.
