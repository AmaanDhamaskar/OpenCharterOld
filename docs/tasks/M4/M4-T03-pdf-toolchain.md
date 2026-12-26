# M4-T03 Verify the PDF sealing and verification toolchain

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T03-pdf-toolchain |
| Base | milestone/M4 |
| Depends on | none |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Select a deployable way to prepare and independently verify digitally sealed PDFs, including a path that keeps sealed contents browser-only.

## Scope

Write docs/decisions/0028-signing-pdf-tools.md and docs/signing-pdf.md using official upstream references. Documentation only. Check existing workspace, licence gating, CI images and supported runtimes. No dependencies, keys, uploads, new services or runner changes in this task.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Match every download to authenticated issuance evidence for the exact company, envelope, revision, finalization, slot, covered digest and certificate. Reject another valid same-certificate PDF even if the uploader reports its matching whole-file hash.
- [ ] Require actual parser readiness and identity in addition to renderer readiness before PDF bytes transfer. Test a native parser that never becomes ready with a working renderer. Preserve all prior isolation checks.
- [ ] Cite the exact released, maintained Java distribution, both Linux architectures, checksums and relevant licensing from upstream. Keep production and test verification separate from issuer key access.
- [ ] Compare maintained licence-compatible tooling against the actual Node 24 worker, browser and hosted CI. Pin proposed stable versions and cite checked APIs for PDF inspection, safe field rendering, certificate setup and replacement, standards-based PDF digital signing and verification. Distinguish verification of file integrity from certificate trust. Identify any licence or lockfile constraints.
- [ ] Provide a credible isolated processing design for untrusted PDFs. Address active content, resource limits, no network, existing signatures, multiple documents, malformed coverage, incremental changes and independent validation of a signed export after tampering. Define what is rejected and how errors stay private.
- [ ] Specify how sealed mode can bind a browser-prepared PDF digest to the reviewed envelope, the authenticated signers and a scoped certificate operation without a generic signing endpoint, server plaintext or key disclosure. Enumerate what the server can and cannot attest. Define tests using disposable certificates without secret output.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check PDF and certificate APIs and independent verification before adding dependencies.

- in_progress — Check PDF processing, sealing and independent verification with the supported runtimes. ADR 0028.

- in_review — PR #403 at d05a92e. Hosted run 51949133013 passed. Independent review assigned. Check API support, dependency licensing, PDF isolation and the sealed signing workflow.

- changes_requested — Round 1 on PR #403. The candidate review could disclose a restricted document to another signer.

- changes_requested — Fix 1 assigned at d05a92e. Require common access to the sealed candidate set before upload, reject disjoint assignments and check at release. Include a denial example and the PDF.js worker startup failure test.

- in_review — PR #403 at 228757b. Hosted run 51952590331 passed. Independent review assigned. Round 2 checks common access before upload and at release, along with native PDF worker startup.

- changes_requested — Round 2 on PR #403. Replace the beta PDF dependency and prevent drawing fallback into the frame.

- changes_requested — Fix 2 assigned at 228757b. Verify stable prehashed CMS issuance and independent PDF coverage checks. Keep digests out of arguments and logs. Document isolation and failure tests for both parsing and rendering.

- in_review — PR #403 at 6c5e2a3. Hosted run 51956468833 passed. Independent review assigned. Round 3 verifies OpenSSL digest signing, independent PDFBox checks and separate browser worker denial tests.

- changes_requested — Round 3 on PR #403. Download evidence and parser readiness need explicit checks. Pin a released Java distribution.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I read both files and checked upstream. The supplied-port parser ignores ready, the uploader reports the file hash and the Java source tag alone cannot establish GA. Reassign PR #403 at 6c5e2a3 for these three boundaries.

- in_review — PR #403 at e9e4e2c. Hosted run 51960916579 passed. Independent review assigned. Round 4 checks issuer evidence for the exact PDF, parser and renderer readiness, and the pinned verifier runtime.

- changes_requested — Round 4 on PR #403. Authenticate the exact serialized signature token in addition to the covered bytes.

- changes_requested — Rewritten task fix 1 assigned at e9e4e2c. Have the issuer commit to the complete canonical reserved token at issuance. Verify it on download alongside the covered bytes. Test distinct valid issuances over identical covered data.

- in_review — PR #403 at e0de2da. Hosted run 51964819829 passed. Independent review assigned. Round 5 checks issuer authentication of the complete signature token and the covered bytes.

- in_review — APPROVE. Hosted run 51964819829 passed. Round 5 approved the PDF toolchain design. Authenticate both signature token and covered bytes. Runtime qualification remains required before activation.

- done — PR #403 squash-merged at 2caf728. Round 5 approved the PDF toolchain design. Authenticate both signature token and covered bytes. Runtime qualification remains required before activation.
