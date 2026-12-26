# M4-T23 Prepare an instance document seal certificate offline

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T23-instance-certificate |
| Base | milestone/M4 |
| Depends on | T18 |
| Requirements | SIG-6 |
| Security-sensitive | yes |

## Goal

Allow an operator to create a dedicated self-signed instance certificate for later authorized activation.

## Scope

Use packages/signing/native/, focused tests under scripts/signing/, the signing job in .github/workflows/verify.yml and docs/signing-certificates.md. Follow decision 0028, docs/signing-pdf.md and T18. Keep existing checks intact. Use disposable synthetic material only. No issuer endpoint, application configuration changes, network at runtime, uploads, live credentials or test artifacts.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the verified OpenSSL runtime with a clean configuration. Generate a non-CA unrestricted RSA key of at least 3072 bits with digital-signature usage and short documented certificate lifetime. Output only the protected PKCS#12 bundle and public certificate to a fresh private operator destination. Do not overwrite or follow preexisting output. Do not activate, sign documents, emit a password or change trust roots.
- [ ] Keep passphrase transport private through a bounded dedicated descriptor. Avoid key or passphrase exposure in arguments, logs, traces, process environment, weak file modes or diagnostics. Constrain temporary material, disable core dumps, clean up on failure and interruption and describe safe offline provisioning, custody and replacement.
- [ ] Run isolated controls in the signing job for matching key and leaf, correct constraints and usage, distinct fresh instances, protected bundle, refusal of missing or weak protection, existing destinations and cleanup after failure. Test that synthetic sentinels stay private. Explain the limits of self-signed trust and that activation requires an independent owner decision.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Build operator setup separately from activation and issuance.

- in_progress — Prepare offline certificate setup using the pinned runtime. Test disposable bundles and safe failure paths. No activation or document signing.

- in_review — PR #415 at 80aa343. Hosted run 51981815448 passed. Independent review assigned. Review private descriptors, credential custody, setup isolation and no-replace publishing. Rerun signing and workspace.

- changes_requested — Round 1 on PR #415. Protect against piped core collection, unsafe pipes, weak repeated secrets and interrupted setup. Record the protection profile.

- changes_requested — Fix 1 assigned at 80aa343. Resolve all five findings including new linked decision docs/decisions/0039-instance-certificate.md. No host-wide changes to the runner or operator machine. Exercise only disposable controls.

- in_review — PR #415 at 997bdaf. Hosted run 51986948885 passed. Independent review assigned. Verify all five fixes, including crash collection, nonblocking private pipes and cancellation at the publication boundary.

- changes_requested — Round 2 on PR #415. Verify actual staged output and enforce the documented private file modes even with inherited default ACLs.

- changes_requested — Fix 2 assigned at 997bdaf. Check the complete staged bundle and public leaf before publication. Exercise exporter success with corrupt output and explicit owner-only modes under a default ACL. Retain all round 1 protections.

- in_review — PR #415 at 1066da2. Hosted run 51991632433 passed. Independent review assigned. Check complete staged verification before publication, private file modes and prior protections.

- in_review — APPROVE. Hosted run 51991632433 passed. Round 3 approved. Offline setup verifies protected output before publishing. Activation requires a separate deployment owner action.

- done — PR #415 squash-merged at 674a8ed. Round 3 approved. Offline setup verifies protected output before publishing. Activation requires a separate deployment owner action.
