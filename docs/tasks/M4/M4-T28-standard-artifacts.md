# M4-T28 Bind standard review and candidate PDF bytes to separate purposes

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T28-standard-artifacts |
| Base | milestone/M4 |
| Depends on | T07, T11, T29 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Persist the exact approved standard rendition and frozen PDF candidate without confusing either with its source or completed artifact.

## Scope

Internal standard payload code and tests in packages/signing/src/, docs/signing-payloads.md and proposed decision 0037. Follow 0031 and 0033. No changes to existing ciphertext interpretation, public exports, viewer rights, application, network, storage or sealed keys.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Introduce the normalized-pdf and seal-candidate purposes for one exact standard resource per version. Preserve the existing input, field, certificate, private metadata and sealed-pdf authentication domains. Bind tenant, envelope, immutable review GUID, key version and resource. Require caller-supplied authorized context. Use the T29 standard output cap for both added PDF purposes and check agreement with the existing PDF limits. Keep payloads size-bounded before decoding or allocation.
- [ ] Test round trips and rejected substitutions across every PDF purpose even with coincident IDs, wrong key, changed version, mode, company, purpose, review and resource, malformed encoding, upper bounds and recovery of existing format data. Use shared encryption and safe diagnostics.
- [ ] Document the independently checked mapping to document, version, slot, attempt and receipt, live access controls, aggregate byte caps and required cleanup. Keep generated bitmaps transient.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Implement the standard counterparts to T20 for reviewed and candidate bytes.

- todo — Use the same measured output ceilings for standard storage and PDF preparation.

- in_progress — Bind normalized reviews and blank PDF candidates to distinct standard encryption purposes. Preserve existing payload recovery and enforce the T29 limits.

- in_review — PR #459 at b13be31. Hosted run 52081089500 passed. Independent review assigned. Check purpose separation, size limits, authenticated context and format 1 recovery.

- in_review — APPROVE. Hosted run 52081089500 passed. Round 1 approved. Distinct authenticated purposes preserve all five existing format 1 payloads.

- done — PR #459 squash-merged at 4a65ac9. Round 1 approved. Distinct authenticated purposes preserve all five existing format 1 payloads.
