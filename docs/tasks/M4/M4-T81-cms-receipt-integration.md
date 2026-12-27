# M4-T81 Match separate real seals on one authored PDF to their own receipts

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T81-cms-receipt-integration |
| Base | milestone/M4 |
| Depends on | T37, T41, T46, T63, T67 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Show that two independently verified issuances with identical covered bytes and leaf still require the correct token digest for release.

## Scope

Synthetic checks only in scripts/signing/, packages/signing/src/pdf/ test support, a separate read-only GitHub Actions qualification and docs/signing-cms.md. Follow docs/signing-pdf.md verification matrix. No application issuance, arbitrary signing inputs, long-lived secrets, public API, network document processing or hosted artifacts.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Build a synthetic frozen T54 candidate and issue two distinct valid T37 results from one disposable eligible leaf for its exact digest using distinct signing times. Give the private fixture only the digest and bounded local synthetic control data. Never expose a general signing command. Use T46 crash, collector and diagnostic protections. Keep documents out of the issuer and the key out of every PDF and verification process, with no secret, digest or content in paths, arguments, environment or logs.
- [ ] Embed each exact issuance using T19 and T58. Reopen the result and require T40 and T62 agreement, the expected leaf, complete independent detached CMS integrity over the actual ranges and the correct T41 receipt. Exercise the documented same-leaf substitute in a fresh T20 encrypted artifact, with its own matching file hash and the first receipt. Require verification_failed, while authentic retrieval and retry pass. Reject modified coverage, padding, token spelling and appended data. Separate offline trust from integrity and receipt evidence.
- [ ] Exercise the checks against real pinned tools in CI on bounded, disposable synthetic fixtures. Use synthetic stalled and oversized responses to check the T63 private pipe and child termination path when reusing the writer harness. Require cleanup on failure, fixed diagnostics, no artifacts or credential persistence, and time and output limits. Document the repeatable test and remaining production isolation and authority gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify complete synthetic exports and discriminate two valid issuances of identical content.

- todo — Include the T63 reviewer’s synthetic pipe failure cases when reusing the writer harness for real CMS.

- in_progress — Verify real distinct same-leaf issuances, independent coverage, scoped matching receipts and failure controls on both native architectures.

- in_progress — PR #479. The full-history scanner flagged a synthetic hexadecimal alphabet. Preserve original commit ed5f655396d8d51dcd32aed922ca5c306ef5b3c7 on 2009713 and amend only the alphabet check with an exact task-branch lease. Scanner rules remain unchanged.

- in_progress — PR #479. Compared all eight files after the task-branch amendment at c073652d25ce73972b4f00fdb1a521c05918154a. Only the synthetic C fixture changed to equivalent hexadecimal range checks. Full-history scan 161191664568 passed without exemptions. Continue qualification.

- in_review — PR #479 at 6c8746a. Hosted run 52130003220 passed. Independent review assigned. Real detached CMS receipt qualification passed on both native architectures in run 52130003225. Review the private fixture boundary and substitution controls.

- changes_requested — Round 1 on PR #479. New launcher needs direct failure and cleanup controls. Missing whitespace case for a valid CMS inside a changed reservation.

- changes_requested — Fix 1 assigned at 6c8746a. Exercise the actual launcher on success, diagnostic sentinel, timeout and overflow. Test whitespace inside the reservation preserving the valid decoded CMS with both readers.

- in_review — PR #479 at 6117a94. Hosted run 52134562987 passed. Independent review assigned. Round 2. Direct launcher and noncanonical whitespace probes passed in both lanes of CMS run 52134562864.

- in_review — APPROVE. Hosted run 52134562987 passed. Round 2 approved. Native CMS run 52134562864 passed exact receipts, substitution denial and launcher controls. Distinguish writer overflow from timeout in follow-up.

- done — PR #479 squash-merged at d494962. Round 2 approved. Native CMS run 52134562864 passed exact receipts, substitution denial and launcher controls. Distinguish writer overflow from timeout in follow-up.
