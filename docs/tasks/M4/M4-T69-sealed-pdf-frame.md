# M4-T69 Serialize sealed PDF ciphertext for exact version checks

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T69-sealed-pdf-frame |
| Base | milestone/M4 |
| Depends on | T20, T29, T65, T70 |
| Requirements | SIG-4, SIG-5, SIG-8 |
| Security-sensitive | yes |

## Goal

Give the browser, private signing service and T65 consent binding one exact binary representation of the encrypted PDF payload.

## Scope

Only internal platform-neutral modules and tests under packages/signing/src/, docs/signing-sealed-resources.md and proposed decision 0048. Preserve profile 2 and the exact T20 authenticated context. No new crypto construction, key access in the worker, upload endpoint, package exports, dependency, persistence or change to profile 1.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Define one unambiguous versioned binary frame for profile 2 only. Include the exact nonce, ciphertext and appended authentication tag. Require independent expected purpose and byte allowance, check sizes before copying, reject empty PDF payloads and disallow unsupported versions and ambiguous fields. Encode and decode with owned bytes. Use standard Web Crypto SHA-256 over the complete exact frame for the private sealed_content_binding in T65. Keep the ciphertext version identifier distinct.
- [ ] Authenticate with the existing T20 browser API on opening. Document how to match the independent expected digest, immutable upload and artifact identities and exact T20 context. Make clear that the service cannot establish plaintext integrity by measuring the frame. Keep inputs and digests out of diagnostics and any Agent or search surface.
- [ ] Test round trips through T20 with all four purposes, a fixed independent byte and digest vector for later SQL checks, corrupt nonce or tag, changes in ciphertext or version, altered contexts, legacy payloads, both directions of cross-mode substitution with actual T70 frames in Node-only tests, detached and mutated byte views, limit edges and fixed errors. No real keys or passphrases.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Pin the exact encrypted payload that T65 reserves for Governance.

- todo — Verify that each mode rejects the other’s exact representation, keeping the standard implementation out of browser code.

- in_progress — Bind T20 sealed PDF ciphertext to a full frame digest and compare both directions of actual cross-mode substitution with T70.

- in_review — PR #465 at d87d306. Hosted run 52090357431 passed. Independent review assigned. Verify bounded framing, authenticated browser recovery, sealed source binding and cross-mode rejection with T70.

- in_review — APPROVE. Hosted run 52090357431 passed. Round 1 approved. Bounded profile 2 framing and cross-mode rejection passed. Private service measures ciphertext while the browser authenticates content.

- done — PR #465 squash-merged at fd7f1af. Round 1 approved. Bounded profile 2 framing and cross-mode rejection passed. Private service measures ciphertext while the browser authenticates content.
