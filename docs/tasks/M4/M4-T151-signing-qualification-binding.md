# M4-T151 Bind retained and staged qualification reports to the owner transition

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T151-signing-qualification-binding |
| Base | milestone/M4 |
| Depends on | T103, T104, T105, T106, T108, T140, T143 |
| Requirements | SIG-6 |
| Security-sensitive | yes |

## Goal

Use the exact checked reports for the deployment owner’s candidate and the issuer’s staged result. Prevent the two evaluation times and report digests from being confused at locked acceptance.

## Scope

Internal TypeScript under packages/signing/src/activation/, related tests and docs/signing-certificate-changes.md. Preserve receipt ancestry and the existing activation path for historical replays, revocation and retirement. No new dependencies, public exports, native issuer changes, secret access, actual activation, storage, supervisor or deployment settings.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] At setup and replacement preflight use a genuine T140 retained report checked against independent pins and the exact T104 record. Require the independently sourced public stage and immutable bundle measurement to match the owner’s full candidate, key identity, certificate intervals, profile, policies and original report. Verify all T106 preflight checks before giving the caller any usable proposed binding. Accept no unverified report projection or stale transition as a substitute. Keep revocation evidence independent of report contents.
- [ ] At locked proposal require fresh T140 comparison on the exact candidate and separately authenticated fresh result for that T106 attempt, epoch, reservation and custody versions. Check the fresh report evaluation instant against the corresponding qualified T105 issuer reading using the native whole-second convention. Recheck approval and validity intervals, age and clock continuity. Preserve the original report digest and time in their existing fields. Include the fresh digest and evaluation instant in the committed staged evidence. Keep the result inert. Specify the checks requiring authenticated callers and primary, operator-independent and issuer custody.
- [ ] Test genuine synthetic reports with a verified owner decision through preflight and proposal, changed bundle or path, lookalike and crossed reports, stale fresh time, changed epoch, clock boundary, missing revocation evidence and receipt recovery. Include a case with two different valid report digests for the same candidate. Show that no report, key material or private inputs leak in diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Join T140 to the T106 decision path before building issuer custody and transition storage.

- in_progress — Bind retained and fresh qualification evidence to the exact deployment owner decision and T106 transition.

- in_review — PR #614 at df2f991. Hosted run 52745220245 passed. Independent review assigned. Check original and fresh qualification bindings, issuer clock boundaries and historical receipts.

- in_review — APPROVE. Round 1 on PR #614. Round 1 approved. Distinct owner and issuer report bindings passed. The reviewer reran an unrelated worker index test timeout successfully.

- done — PR #614 squash-merged at 2cacde5. Round 1 approved. Distinct owner and issuer report bindings passed. The reviewer reran an unrelated worker index test timeout successfully.
