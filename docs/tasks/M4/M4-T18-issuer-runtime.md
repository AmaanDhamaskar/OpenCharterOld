# M4-T18 Qualify the pinned OpenSSL runtime for signing

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T18-issuer-runtime |
| Base | milestone/M4 |
| Depends on | T03 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Make the documented stable OpenSSL APIs available reproducibly for signing and independent verification. Establish a separate signing check in CI before adding certificate operations.

## Scope

Packaging scripts under scripts/signing/, tests, .github/workflows/verify.yml and docs/signing-runtime.md. Use accepted decision 0028. No live material, production keys, certificate requests, network at runtime, application code, publish, caches of untrusted code or changes to the existing check requirements.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Obtain the exact upstream 3.5.10 release at build time with independently verified SHA-256 from official upstream release evidence. Validate before unpacking or execution. Install an isolated, non-system libcrypto, header and CLI tree with no global provider or trust settings. Document supported Linux targets, update process and licence notices.
- [ ] Add a separate read-only signing job to verify, using the repository's pinned checkout with credentials disabled, an explicit timeout and no secrets. Run a reproducible native compile/link smoke test for CMS_final_digest, CMS_CADES, PKCS12_parse and supported runtime version. Reject system library fallback, mismatched source digest, wrong version and missing artifacts. Keep the existing workspace job and security checks intact.
- [ ] Use fixed diagnostics and local synthetic controls for failure paths. Verify the new hosted job actually runs and passes and record timing. No signing in this task. Keep hosted resource costs reasonable. Document any architecture-specific packaging constraints for the integration matrix.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Provision the stable native prerequisite before implementing the issuer.

- in_progress — Qualify the pinned OpenSSL toolchain in a separate read-only signing job. Verify release integrity before building and prove runtime linkage. Preserve all existing checks.

- in_review — PR #411 at f1f10c7. Hosted run 51975263815 passed. Independent review assigned. Verify checksum and staging, static linkage, version and failure controls. Rerun signing and workspace jobs.

- in_review — APPROVE. Hosted run 51975263815 passed. Round 1 approved. Verified the pinned build and static linkage on Linux x86-64. Arm64 qualification remains in the deployment matrix.

- done — PR #411 squash-merged at 15f8d14. Round 1 approved. Verified the pinned build and static linkage on Linux x86-64. Arm64 qualification remains in the deployment matrix.
