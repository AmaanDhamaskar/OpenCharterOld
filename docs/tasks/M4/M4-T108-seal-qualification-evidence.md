# M4-T108 Bind the inspected public certificate path and qualification results

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T108-seal-qualification-evidence |
| Base | milestone/M4 |
| Depends on | T24, T25, T37, T64, T103, T107 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Provide immutable qualification evidence the offline owner and issuer can independently compare for the very same candidate.

## Scope

Only a private native report builder and tests in packages/signing/native/, scripts/signing/, docs/signing-qualification-report.md and proposed decision 0071. Use T103's exact commitments, the qualified T24, T25 and T107 libraries and the existing native jobs. No installation, real materials, application entry points, new dependencies or release of private bundle contents.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use one bounded snapshot of the actual protected bundle with private passphrase input. Inspect, check policy and qualify capacity against the exact pin before admitting evidence. Produce only the fixed versioned, bounded protected report with the exact public leaf and complete certificate set, authoritative ordered path, validity bounds, leaf and SPKI fingerprints, bundle commitment, qualification time, qualified runtime and policies, seal profile and capacity result. Exclude private material and arbitrary diagnostics.
- [ ] Match the T103 certificate set vector independently. Derive the key identity from the canonical public parameters using the profile in T64. Include the exact canonical encoding rules. Use an unambiguous canonical encoding and platform SHA-256 for the report and set bindings required by T103. Specify how importing the report for a staged bundle compares the exact original qualification and separately rechecks current eligibility without confusing a fresh timestamp with the original evaluation time. Document private custody and display restrictions.
- [ ] Check the report against independent public fixture encodings and digests, including reordered inputs, a reprotected bundle, altered chain, mismatched pin, expired material, over-capacity set, incorrect passphrase and partial failures. Run native x86-64 and arm64 tests with T46 protections. Assert private buffers are cleaned and outputs and diagnostics contain no secrets.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Tie owner confirmation to exact native qualification and stage revalidation.

- todo — Keep the canonical leaf public-key identity stable across reissued certificates.

- in_progress — Bind the ordered public path and T107 qualification under T103 commitments. Propose ADR 0071.

- in_review — PR #520 at d9ba912. Hosted run 52262251631 passed. Independent review assigned. Review ADR 0071 against the canonical T103 scope and T106 staged checks. Native qualification and CMS receipts passed.

- changes_requested — Round 1 on PR #520. Check strict DER including nested names. State the mandatory imported material match before any private issuer use and distinguish original and staged times.

- changes_requested — Fix 1 assigned at d9ba912. Fix 1. Address both review findings and independently assert the certificate-set and report commitments. Keep the private qualification builder offline.

- in_review — PR #520 at 22fffac. Hosted run 52269516968 passed. Independent review assigned. Fix 1. Both native targets passed DER controls and CMS checks. Verify revised issuer ordering and time mapping.

- in_review — APPROVE. Hosted run 52269516968 passed. Round 2 approved. Bounded report, exact DER and staged issuer ordering verified on both targets. Private activation remains gated.

- done — PR #520 squash-merged at cd8470b. Round 2 approved. Bounded report, exact DER and staged issuer ordering verified on both targets. Private activation remains gated.
