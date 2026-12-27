# M4-T91 Qualify the PKI.js module and the local certificate verification inputs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T91-pdf-browser-cms-tools |
| Base | milestone/M4 |
| Depends on | T03, T37, T41, T90 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Select and check the browser CMS verification dependency and bounded input contract for the authenticated export.

## Scope

Only packages/signing/package.json, pnpm-lock.yaml, focused development checks under packages/signing/src/pdf/ or scripts/signing/ and the named documentation. Use Node 24.23.0 and the repository pnpm. T53's temporary read-only resolution pattern is allowed on the task branch with a fixed public npm registry, no lifecycle scripts, no credential persistence, no uploads and only bounded public package metadata output. Remove the temporary job before review. No edits to unrelated pins, exports, app code, shipped bundles or CI licence and age gates. Add docs/signing-browser-cms.md and proposed decision 0062. Follow ADR 0028, docs/signing-pdf.md and the T37 profile. No signing implementation, certificate setup, production verifier or fetching trust material.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use official release and advisory information. Verify version, supported engines, scripts, exact registry integrity, transitive and optional packages, third-party notices, source and redistribution obligations and release-age policy. Record licence details in the PR. If the ADR pin no longer fits, identify a compatible supported stable alternative and record the rationale. Block production use until the packaged browser tests pass.
- [ ] Qualify the exact PKI.js development dependency and ASN.1 and Web Crypto interfaces against the T37 profile. Document browser-compatible imports without Node-only or remote runtime dependencies. Identify strict size, structure and algorithm checks needed before using the general verification API, including CAdES attributes, the historical leaf and exact evidence. Keep offline trust and integrity results separate.
- [ ] Use bounded synthetic checks to exercise the real dependency's DER input path and failure handling without exposing input bytes. Verify the pinned module versions and required interfaces. Document which checks still need the packaged Chromium build and the T81 positive and denial cases. No new private keys in this task.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Resolve the browser verifier after the PDF.js task releases the package manifest and lockfile.

- in_progress — Qualify browser CMS verification inputs under the existing lock and licence policy. No private keys or production verifier.

- in_review — PR #494 at 691230c. Hosted run 52177716422 passed. Independent review assigned. Both native CMS jobs passed in run 52177716439. Qualify npm stable pkijs 4.0.1 with asn1js 4.1.0 as development inputs.

- in_review — APPROVE. Hosted run 52177716422 passed. Round 1 approved. PKI.js 4.0.1 and ASN1.js 4.1.0 qualified as development dependencies. Packaged browser checks still required.

- done — PR #494 squash-merged at 39d3002. Round 1 approved. PKI.js 4.0.1 and ASN1.js 4.1.0 qualified as development dependencies. Packaged browser checks still required.
