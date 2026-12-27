# M4-T70 Serialize encrypted standard PDFs for private storage

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T70-standard-pdf-frame |
| Base | milestone/M4 |
| Depends on | T28, T29 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Preserve exact standard PDF ciphertext identities for the original, normalized preview, candidate and final artifact.

## Scope

Only Node-only internal modules and tests in packages/signing/src/, docs/signing-payloads.md and proposed decision 0049. Keep T07 and T28 authentication and recovery unchanged. No new cryptography or keys, external access, network, package exports, UI or database changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Specify one distinct versioned binary storage encoding for the original authenticated wrapper, with fixed-width nonce and tag and bounded ciphertext. Support only the four PDF purposes from T07 and T28. Apply the lower of applicable T29, payload and remaining byte limits before decoding or copying. Enforce canonical encodings and return private owned copies. Measure the entire frame with standard SHA-256 for later PostgreSQL verification.
- [ ] Require independent context, immutable document, source, review, key and artifact identities and the explicit authenticated open step. Explain how later services check current access, candidate attempts and issuance receipts. Preserve the separation between encrypted storage identity, PDF hash, covered hash and token digest.
- [ ] Test real wrapper round trips for every PDF purpose, denied substitutions and cross-mode frames, unsupported encodings or versions, size limits, detached or mutated views and a fixed independent compatibility vector. Keep all failures free of content and identifiers.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Give each encrypted standard PDF a stable storage representation without changing authentication.

- in_progress — Define the standard binary storage frame and fixed SQL compatibility vector without changing authentication or existing recovery.

- in_review — PR #462 at ec4c6b2. Hosted run 52085346164 passed. Independent review assigned. Check canonical encoding, whole-frame identity, ceilings, snapshots and independent authenticated recovery. T69 exercises the eventual sealed format.

- in_review — APPROVE. Hosted run 52085346164 passed. Round 1 approved. Standard storage identity covers every frame byte. T69 adds cross-mode checks and T71 verifies the reference digest in PostgreSQL.

- done — PR #462 squash-merged at a463453. Round 1 approved. Standard storage identity covers every frame byte. T69 adds cross-mode checks and T71 verifies the reference digest in PostgreSQL.
