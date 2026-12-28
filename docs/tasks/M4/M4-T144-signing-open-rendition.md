# M4-T144 Open one pinned review PDF and measure the authenticated background

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T144-signing-open-rendition |
| Base | milestone/M4 |
| Depends on | T16, T20, T28, T29, T69, T70, T71, T79, T130 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Turn a T71 normalized artifact into a measured T130 result using only its independently pinned review context, exact frame and authorized key.

## Scope

Internal helpers and tests in packages/signing/src/pdf/ and packages/signing/src/sealed/ and docs/signing-normalized.md. Keep the Node and browser dependency graphs separate. No new export from the package, grants, server receipt of sealed plaintext, key storage, network, PDF display or changes to wire formats.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide distinct private worker and browser openers. Require independently resolved expected identity, mode, purpose, document slot, exact source version, review revision, resource, key parameters or key version, ciphertext version, sealed upload identity where applicable, complete frame length and SHA-256 and reviewed page count. Require exact agreement with the observed stored slot. Use the T71 and T79 projections. Describe how the caller establishes independent expectations, the complete review, authorization, custody and live grants. A caller assertion of validity cannot substitute for a check.
- [ ] Bound and snapshot all inputs before yielding. Check the T70 or T69 frame and full digest before opening in the expected normalized-pdf context under T28 or T20. Reopen the actual authenticated plaintext with T130 using remaining byte, page and pixel limits and the same cancellation signal. Check exact lengths and pages. Bind the immutable successful result to the checked slot and mode inside that job so later code can reject copies and lookalikes. Keep browser work local. Release transient private buffers promptly, clear owned sensitive byte arrays where possible and use fixed diagnostics.
- [ ] Test actual sealed and standard encrypted T84 fixtures including secure send in standard mode. Cover wrong keys or parameters, swapped slots and versions, non-normalized purposes, altered ciphertext and tags, equal geometry with different authenticated backgrounds, page mismatch, limits, mutation during async work, copied results and cancellation. Do not grant T85 mapping authority from a single slot.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check the exact private frame and measure only the resulting authenticated bytes.

- in_progress — Open independently pinned standard and sealed renditions with T70 and T69. Measure actual plaintext with T130 and preserve the exact per-job identity.

- in_review — PR #536 at d87845e. Hosted run 52331700955 passed. Independent review assigned. Verify independent slot authentication and immutable measurements under the original job.

- changes_requested — Round 1 on PR #536. Reject typed-array metadata before enumeration and clear owned compressed and count-only RGB chunks.

- changes_requested — Fix 1 assigned at d87845e. Address both findings in the shared browser-data and stream helpers on the rendition path. Test bounds, cleanup and cancellation without clearing caller-owned or retained data.

- in_review — PR #536 at 335b11f. Hosted run 52338727052 passed. Independent review assigned. Round 2 checks typed-array rejection and owned stream copy cleanup on all paths.

- in_review — APPROVE. Hosted run 52338727052 passed. Round 2 approved. Authenticated each pinned PDF before measurement. Typed arrays are rejected before metadata enumeration and the stream reader clears owned temporary chunks.

- done — PR #536 squash-merged at b66b9cb. Round 2 approved. Authenticated each pinned PDF before measurement. Typed arrays are rejected before metadata enumeration and the stream reader clears owned temporary chunks.
