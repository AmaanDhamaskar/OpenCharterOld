# M4-T210 Require explicit allocation success in the private Splash build

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T210-signing-poppler-allocation |
| Base | milestone/M4 |
| Depends on | T74, T114, T187, T201, T209 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Make bitmap allocation failure a terminal result before use, including when the intended dimensions are already one pixel.

## Scope

Private C++ and tests under apps/worker/src/signing/pdf_poppler_native_* and scripts/signing/pdf_poppler_native_* plus docs/signing-poppler-probe.md. Use T201 and keep the existing packaged controls. The existing .github/workflows/pdf-inspector.yml may run a separate bounded modified-source profile alongside the original controls. Preserve both native architectures, pinned actions, minimal read-only permissions, no persisted credentials and all current checks. No new dependencies, copied upstream files, public endpoints, staging, user inputs, artifact uploads or production activation. Allow a narrowly targeted original build-time modification on the verified source inside the sandbox. Record exact preconditions and resulting digests. Preserve unmodified source qualification.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the exact verified patched source from T201 and verify the reviewed modification before compiling. Fail on any unexpected input or linkage. Identify the modified profile separately. Check the T187 initial bitmap, mask, resize and related storage outcomes before any use. Treat missing data, wrong stride or dimensions, overflow or fallback as terminal. Do not depend on test interposition for the decision.
- [ ] Retain the approved geometry and required allocation bounds. Give the private caller a fixed failure path and discard provisional output on any failure. Exercise real successful initial, reuse and resize paths and deterministic synthetic failure at each relevant storage allocation including 1 by 1 requests. Check no drawing or release follows a failed allocation.
- [ ] Document which sites remain unavailable or out of profile. Require a reproducible, independently identified modified build and preserve T209 plan checks and original T187 controls.
- [ ] Run the packaged and rebuilt native controls on x86-64 and arm64 using the existing offline sandbox. Use only synthetic inputs and fixed diagnostics. Keep T82 closed and record licences, source and distribution obligations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check actual allocation success before Splash can use the bitmap.

- todo — Allow separate bounded jobs for the modified build to preserve the original source and packaged checks.

- in_progress — Require explicit bitmap storage success before use. Preserve T209 profile checks and qualify the modified build separately.

- in_review — PR #600 at 064f3af. Hosted run 52678445317 passed. Independent review assigned. Check the pinned modified build, explicit storage results and 16 failure controls alongside both existing profiles.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #600. The existing failure tests do not observe internal pixel clearing or independently exercise stride and dimension checks.

- changes_requested — Fix 1 assigned at 064f3af. Observe the internal bitmap clear in the test profile and vary individual metadata fields independently. Preserve release restrictions and verify profiles.

- in_review — PR #600 at dc30b25. Hosted run 52684780139 passed. Independent review assigned. Verify the bitmap clear observation and all independent dimension and allocation controls.

- in_review — APPROVE. Round 2 on PR #600. Round 2 approved. Observed the bitmap clear boundary and all 19 denial cases on both architectures. Synthetic use only.

- done — PR #600 squash-merged at 547117c. Round 2 approved. Observed the bitmap clear boundary and all 19 denial cases on both architectures. Synthetic use only.
