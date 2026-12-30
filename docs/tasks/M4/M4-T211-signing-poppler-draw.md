# M4-T211 Bind the checked set to the actual Splash draw

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | todo |
| Branch | task/M4-T211-signing-poppler-draw |
| Base | milestone/M4 |
| Depends on | T61, T74, T76, T94, T114, T127, T128, T186, T187, T200, T209, T210 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Draw one synthetic slot at a time from the same approved source set and carry the live geometry checks through the first and final pixels.

## Scope

Private C++ and tests under apps/worker/src/signing/pdf_poppler_native_* and scripts/signing/pdf_poppler_native_* plus docs/signing-poppler-probe.md. Use T201 and keep the existing packaged controls. The existing .github/workflows/pdf-inspector.yml may run a separate bounded modified-source profile alongside the original controls. Preserve both native architectures, pinned actions, minimal read-only permissions, no persisted credentials and all current checks. No new dependencies, copied upstream files, public endpoints, staging, user inputs, artifact uploads or production activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep the complete ordered plans and immutable descriptors for the original T209 job. Require the actual T186 whole-set result through a private correlated one-use grant. Recheck the actual dispatch and plan immediately before any allocation. Require T210 success. Verify the exact matrix and active crop during draw. Deny stale, changed, partial, replayed or cancelled work, including late failures.
- [ ] Enforce the T114 draw profile including opaque white top-down RGB, fixed 144 DPI, no annotation rendering or antialiasing and the T76 white fractional edge policy. Enforce T29 residual surface and byte limits. Check one provisional P6 result at a time with the T76 reader. No usable prefix, no artifacts on failure. Keep unqualified font paths unavailable.
- [ ] Check actual colored corners at all rotations, fractional and translated crops, wrong or absent clipping, incorrect transform, mismatched source, failure after a successful first page, extra output, cancellation and deadlines. Prove job and buffer cleanup. Document the font, transport, process and release requirements still outstanding.
- [ ] Run the packaged and rebuilt native controls on x86-64 and arm64 using the existing offline sandbox. Use only synthetic inputs and fixed diagnostics. Keep T82 closed and record licences, source and distribution obligations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check live rendering against the approved plans with synthetic pages.

- todo — Allow separate bounded jobs for the modified build to preserve the original source and packaged checks.
