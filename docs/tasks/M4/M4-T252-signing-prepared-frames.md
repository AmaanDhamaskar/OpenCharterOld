# M4-T252 Verify the complete encrypted frame set from a committed preparation

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T252-signing-prepared-frames |
| Base | milestone/M4 |
| Depends on | T71, T79, T88, T144, T145, T231, T237, T240, T241, T242 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Supply the checked private artifacts for T242 from a committed T240 exchange using the T88 frame contract.

## Scope

Private TypeScript under packages/signing/src/guest-verification/ and directly related private PDF modules, tests and docs/signing-document-worker.md. No SQL, web route, production grants, arbitrary input rendering or release to the browser.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require authenticated original preparation, corresponding trusted audit and live custody. Check the complete ordered set one frame at a time via a bounded private reader. Enforce canonical Base64, digest, version, length, metadata, stage and process budgets before use. Verify T79 and T231 against independently resolved inputs, including ungranted slots only inside the private lane. Reject unsupported link profiles, late cancellation, replacement or loss of authority.
- [ ] Authenticate and measure standard originals against independently authorized exact Vault versions and renditions against T144 and T145. Require qualified private processing for source and preview observations. Hand T242 only the requested permitted normalized download or checked rendered preview, never PDF for preview-only. For sealed signing measure the full frame set and pass only the selected exact permitted ciphertext. Never open sealed content. Confirm the T241 output kind, digest and size. Dispose of buffers and staged results on all paths.
- [ ] Exercise T242 with real encrypted synthetic frames, different grants and both modes. Cover canonical encoding, per-frame and aggregate limits, tenant, slot, source and digest substitutions, late failures and interrupted reads. Document required deployment qualification of reader, renderer, memory and cleanup.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify T240 frames under T88 before a single T241 transfer.

- in_progress — Supply the exact checked private representation to T242 from T71 authenticated frames. Work separately from the T266 database fixture and T251 manifest.

- in_review — PR #650 at 077296d. Hosted run 52944697545 passed. Independent review assigned. Private one-use reader verified on standard and sealed T242 commands.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #650. Close the output handoff race, acknowledge reader retirement and recheck authority before key access and decrypt.

- changes_requested — Fix 1 assigned at 077296d. Require confirmed cleanup and current custody through every sensitive step. Cover cancellation and failed retirement.

- in_review — PR #650 at 7fc6ba9. Hosted run 52952090287 passed. Independent review assigned. Checks late handoff cleanup, reader retirement before reuse and live custody before opening protected inputs.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #650. Cancellation can release the process during a plaintext copy. The copy can also start after expiry.

- changes_requested — Fix 2 assigned at 7fc6ba9. Keep the T88 reservation through delayed copy cleanup, recheck after mapping and cover both cases.

- in_review — PR #650 at bbc29f1. Hosted run 52959788235 passed. Independent review assigned. Checks reservation through pending copies and late cleanup, plus expiry after mapping. PDFBox retry passed.

- in_review — APPROVE. Round 3 on PR #650. Round 3 approved. The prepared frame reader verifies the exact set, checks custody before copying and holds the process through cancellation cleanup.

- done — PR #650 squash-merged at 87261d6. Round 3 approved. The prepared frame reader verifies the exact set, checks custody before copying and holds the process through cancellation cleanup.
