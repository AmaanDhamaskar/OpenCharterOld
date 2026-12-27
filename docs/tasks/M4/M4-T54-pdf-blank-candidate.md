# M4-T54 Freeze a single PDF with an exact empty signature reservation

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T54-pdf-blank-candidate |
| Base | milestone/M4 |
| Depends on | T40, T53 |
| Requirements | SIG-1, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Finish a newly authored candidate before any confirmation or certificate request without serializing it again.

## Scope

Only internal modules and synthetic tests in packages/signing/src/pdf/ for T53 authoring and docs/signing-blank-candidate.md. Follow ADR 0028. Consume a newly owned writer document in isolation. No user PDF input, public exports, signing key, CMS issuance, UI, worker launcher or release.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Create exactly one reachable terminal signature field and signature dictionary for the agreed detached profile. Reserve the T19 canonical blank token and fixed space for the direct four-integer ByteRange. Locate offsets from checked structure, never a substring search. Finalize positions and integers without shifting any other bytes. Reject preexisting signatures or forms and malformed or ambiguous structure.
- [ ] Apply T29 limits including the entire reservation and layout overhead before allocating final output. Reopen the exact frozen snapshot through T40 and return its verified coverage bindings. Leave the writer document unusable for retry against a different review. Document immutable ownership, cleanup, isolated writer limits, actual receipt checks and later independent PDFBox comparison.
- [ ] Verify a synthetic single-page and multi-page file through T40 and a separate digest computation. Test coincidental markers in streams, repeated authoring attempts, changed lengths, duplicate roles and budget failures, including both processing modes. Require fixed errors without byte dumps, digests or input details.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Finalize all covered bytes before the first approval of a seal candidate.

- in_progress — Use the qualified T53 CommonJS entry in Node fixtures. Keep runtime selection separate from shared authoring logic. Require an exact reservation through T40 before any approval.

- in_review — PR #446 at 17e31ca. Hosted run 52054870449 passed. Independent review assigned. Verify final sizing, candidate ownership, reserve and range placement and T40 coverage of the exact snapshot.

- changes_requested — Round 1 on PR #446. A root Pages node with a Parent reference can survive the authoring check.

- changes_requested — Fix 1 assigned at 17e31ca. Require an absent Parent on the serialized page tree root. Test self-reference and clarify when to add the sealed marker.

- in_review — PR #446 at 1218a2b. Hosted run 52058574523 passed. Independent review assigned. Round 2 covers the full freeze helper and the added root Parent rejection, regression and sealed marker documentation.

- in_review — APPROVE. Hosted run 52058574523 passed. Round 2 approved. Freeze one candidate with exact coverage. Root Parent references fail, including the synthetic cycle.

- done — PR #446 squash-merged at 5da2c44. Round 2 approved. Freeze one candidate with exact coverage. Root Parent references fail, including the synthetic cycle.
