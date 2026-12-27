# M4-T57 Qualify a checksum-pinned independent PDFBox runtime

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T57-pdfbox-runtime |
| Base | milestone/M4 |
| Depends on | T53, T45 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Make the independent export verifier reproducible before it handles any signed document.

## Scope

Only scripts/signing/ runtime build and qualification tools, a separate read-only job or step in .github/workflows/verify.yml, docs/signing-pdfbox.md and proposed decision 0045. Use ADR 0028 and its exact Temurin JRE pins. No live documents or key material, production launcher, package changes, signing service or verifier implementation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Pin the exact maintained PDFBox library and required runtime jars from official release sources, including PDFBox IO, FontBox and Commons Logging. Verify checksums and versions before use. Record official provenance and licence notices, including JRE and any bundled terms. Avoid optional dependencies, system classpath fallback and unverified network installs. Keep the keyless verification runtime separate from signer jobs.
- [ ] Select only the ADR 0028 Linux glibc architectures and exact runtime pins. Confirm the selected JRE and each classpath component using a small isolated synthetic smoke test. Bound downloads and subprocesses, keep temporary directories private, and fail safely on missing tools, unsupported architecture, mismatched identity, tampering or failed cleanup. No packages, jars, Java runtime, cache or generated outputs in the repository.
- [ ] Exercise the installed runtime and negative controls in GitHub Actions with pinned actions, read-only permission and no persisted credentials. Keep every existing CI gate. Document hosted platform evidence, a repeatable local check and remaining architecture, production isolation and PDF verification work.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare a keyless verifier runtime with fixed artifacts and explicit notices.

- in_progress — Qualify the independent pinned keyless PDFBox runtime and notices in its own job. Propose decision 0045.

- in_review — PR #449 at b277c6b. Hosted run 52062108980 passed. Independent review assigned. Verify checksum selection, runtime identity, licence record, cleanup and the new PDFBox job independently.

- changes_requested — Round 1 on PR #449. Older curl versions can miss the transfer cap for unknown lengths.

- changes_requested — Fix 1 assigned at b277c6b. Enforce the transfer bound before or during download and document it. Check CR-only manifest entries. Test both guards.

- in_review — PR #449 at c81d1ed. Hosted run 52065591541 passed. Independent review assigned. Round 2 checks the curl and libcurl prerequisite before transfer, manifest line endings and full runtime job.

- in_review — APPROVE. Hosted run 52065591541 passed. Round 2 approved. The keyless PDFBox job verifies pinned artifacts and runtime identity. Download and classpath guards passed.

- done — PR #449 squash-merged at adafba6. Round 2 approved. The keyless PDFBox job verifies pinned artifacts and runtime identity. Download and classpath guards passed.
