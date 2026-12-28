# M4-T143 Read native qualification evidence in the private TypeScript checker

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T143-seal-report-interoperability |
| Base | milestone/M4 |
| Depends on | T46, T64, T67, T68, T81, T103, T106, T107, T108, T140 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Exercise the actual T108 native report and T140 reader together on x86-64 and arm64. Keep the check independent of deployment secrets and outside any signing service.

## Scope

Use the existing synthetic report fixtures, scripts/signing/ private qualification harness, .github/workflows/signing-cms-receipt.yml and docs/signing-qualification-report.md. No production code or public exports, new dependencies, runtime credentials, user data, deployable output or changes to the pinned runtime.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] On both CMS receipt architectures build against the same pinned native installation and use actual T108 output and its digest with the Node 24 T140 reader. Cover the self-signed leaf and full ordered certificate path. Include a native-qualified synthetic self-signed leaf with canonically equivalent but differently rendered issuer and subject common names as identified in T140 round 1. Match T103 fields, signed windows including pre-epoch, expiry, exact canonical key, bound, runtime and policy with independent evidence. Check the retained and later reports of one exact bundle and the two time and digest fields. Reissue or reprotect a candidate and demonstrate comparison refusal.
- [ ] Preserve T46 isolation, T81 checks and T108 fixture coverage. Use only private bounded handoff after the native process has exited. Keep bundle, passphrase and private keys out of the reader. Test missing, crossed or changed evidence, wrong pins, failure cleanup and fixed diagnostics. Check no raw certificate, report, digest or private input reaches logs, process arguments, environment or artifacts.
- [ ] Keep the workflow paths and read-only permissions current. Document the reproducible test and how it differs from issuer custody, live time, activation and human authorization. Update the reference to accepted ADR 0071.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use the T81 jobs for direct native-to-TypeScript interoperation before connecting the owner control process.

- todo — Include the T140 equivalent distinguished names case in direct native interoperation.

- in_progress — Use the existing CMS receipt jobs for the exact T108 to T140 interoperation checks. Include equivalent distinguished names.

- in_review — PR #526 at 028a21e. Hosted run 52289960448 passed. Independent review assigned. Verify native to Node report interoperability on both targets alongside existing signing and CMS controls.

- changes_requested — Round 1 on PR #526. The over-limit fixture also fails JSON parsing, so it does not establish that the size limit works.

- changes_requested — Fix 1 assigned at 028a21e. Fix 1. Use the same valid padded report exactly at 768 KiB and one byte over. Keep fixed diagnostics and both native jobs.

- in_review — PR #526 at df00e98. Hosted run 52296554820 passed. Independent review assigned. Fix 1. Recheck the exact size boundary with a valid report and both native targets.

- in_review — APPROVE. Hosted run 52296554820 passed. Round 2 approved. Both native targets passed the private T108 to T140 interoperability and 768 KiB limit controls.

- done — PR #526 squash-merged at f718eb7. Round 2 approved. Both native targets passed the private T108 to T140 interoperability and 768 KiB limit controls.
