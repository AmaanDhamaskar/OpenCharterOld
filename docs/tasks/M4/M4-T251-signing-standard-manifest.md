# M4-T251 Commit to the checked standard candidates and frozen signature history

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T251-signing-standard-manifest |
| Base | milestone/M4 |
| Depends on | T41, T64, T79, T95, T116, T151, T223, T231, T232, T237 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Give the approving administrator and private issuer one reproducible identity for the complete standard set. Bind it to the exact send decision, checked candidates, committed evidence prefix and certificate generation.

## Scope

Private server modules and tests in packages/signing/src/ plus docs/signing-standard-manifest.md. Follow docs/signing-pdf.md, docs/signing-activation.md and T232. No external API, migration, acquisition of credentials, authorization, activation, signing effect or deployment.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Define and document a closed versioned canonical encoding with domain separation, unambiguous framing and bounded inputs. Derive the complete standard stage from T79 and T231. Bind the exact reviewed company, envelope, revision, commitment, linked subject, send decision, applicable grant versions, frozen count, head, signature and consent pairs. Preserve v1 review bytes. Refuse modes or links without supported checks.
- [ ] Consume the exact T223 checked projection while the lease is valid. Verify the complete T40 ordered set including document and source version, normalized and candidate resource and ciphertext versions, measured coverage, checked page evidence and immutable approved attempt scope. Bind the qualified certificate, generation, leaf, profile, assembler or authorized private service, fresh expiring finalization nonce and purpose. Recompute against independently authenticated records before accepting a stored commitment. Keep secret and low-entropy private data outside the projection.
- [ ] Test a real two-director T223 run, independently assembled encoding and digest, parallel and ordered histories, missing and changed facts, expired or crossed attempts, changed grants, changed slot bytes and order, revoked lease and wrong certificate. Distinguish this digest from the separate human approval, durable authorization and live issuer checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Replace the simulated T232 manifest with an independently verifiable standard commitment.

- in_progress — Implement and independently check the manifest for a complete standard candidate set and frozen signing history. Keep T223 private and preserve T232.

- in_review — PR #647 at 3d1edb2. Hosted run 52928505107 passed. Independent review assigned. T223 serial and parallel two-director manifest encodings compared independently.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #647. Original artifact identities, exact certificate evidence and bounded journal reads need changes.

- changes_requested — Fix 1 assigned at 3d1edb2. Cover all original artifact identifiers, exact scoped qualification and an owned bounded journal.

- in_review — PR #647 at d8ca844. Hosted run 52935165644 passed. Independent review assigned. Round 2 covers original input identity, exact retained certificate evidence and a bounded journal.

- in_review — APPROVE. Round 2 on PR #647. Round 2 approved. Rechecked mergeability and disjoint scope. Exact qualification record, bounded journal and original identities verified.

- done — PR #647 squash-merged at a88ef4a. Round 2 approved. Rechecked mergeability and disjoint scope. Exact qualification record, bounded journal and original identities verified.
