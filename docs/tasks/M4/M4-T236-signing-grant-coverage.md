# M4-T236 Match authoritative grant signers to the exact instrument

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T236-signing-grant-coverage |
| Base | milestone/M4 |
| Depends on | T16, T22, T78, T79, T89 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Require the exact instrument and each required party's own signature field in a linked Equity signing review.

## Scope

Private grant-specific TypeScript and tests under packages/signing/src/ and docs/signing-grants-handoff.md. Use the T78 projection and ADR 0060. Leave the common T79 verifier, web, public exports, migrations, Equity and enablement unchanged.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate the two exact source references, their permitted slot choices and the authoritative party projections for standard signing under the tenant and immutable review. Check a complete one-to-one match with the independently selected parties and execution requirements, contact and delivery assignments. Enforce the instrument version, grant and signature field for every party required to execute the instrument, including the holder. Preserve the exact reviewed consent as separate evidence. Apply document and grant checks if the consent has a slot. Reject privileged, crossed, missing, duplicate, expired-at-cutoff, unsupported or ambiguous inputs.
- [ ] Produce only the canonical source and sorted party tuples for the ADR 0060 v2 encoding. Keep identifiers and full versions exact. Use closed bounded projections, immutable results and fixed private errors. Do not include mailbox, contact contents or authority evidence bytes. Keep separate the required live permission, mailbox, appointment and evidence verification by the service.
- [ ] Exercise synthetic individual and institutional holders, issuer and representative cases, evidence-only and included consent, multiple signers and documents, wrong slot and version, forged role or requirement, signatures on another slot, changed contact, extra and missing bindings, invalid routing and mode, and mutation. Verify existing commitment vectors remain unchanged.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Enforce each authoritative party's own signature coverage before encoding a grant review.

- in_progress — Resolve the complete grant signatory set and require each necessary signature on the exact instrument version under ADR 0060.

- in_review — PR #631 at df6f1c7. Hosted run 52844478554 passed. Independent review assigned. Review authoritative party coverage and signature fields on the instrument’s exact version.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #631. One holder can have inconsistent self identities. The version test misses the independent T78 comparison.

- changes_requested — Fix 1 assigned at df6f1c7. Require a consistent person or organization for each logical party. Test multiple representatives, duplicate self authority and both projections agreeing on the wrong version.

- in_review — PR #631 at 83604f7. Hosted run 52851578293 passed. Independent review assigned. Check consistent holder identity, distinct organizational representatives and regression for the T78 version check.

- in_review — APPROVE. Round 2 on PR #631. Round 2 approved. Exact instrument signatures, consistent holder identity and distinct authorized representatives checked against T78.

- done — PR #631 squash-merged at 9c9ac4e. Round 2 approved. Exact instrument signatures, consistent holder identity and distinct authorized representatives checked against T78.
