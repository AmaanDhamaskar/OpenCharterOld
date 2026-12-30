# M4-T89 Specify the two distinct Equity signing handoffs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T89-signing-grant-contract |
| Base | milestone/M4 |
| Depends on | T11, T16, T27, T52, T66, T79, T88, T95 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Preserve the posted award handoff and turn a completed pending grant into a separately reviewable proposal.

## Scope

Documentation only. Proposed decision 0060, docs/signing-grants-handoff.md and links from docs/grants.md. Inspect the M2 grant packet, proposal, evidence and posting implementation, ADR 0027 and docs/signing.md. No Equity code or migration changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Trace the exact actual M2 handoff types and available identifiers. Specify a tenant-bound immutable review projection for an already posted award, its original holder, authoritative signer mailbox, current award, instrument and consent versions and typed packet digest. Bind appointment or institutional authority where applicable. Link completion evidence once without proposing or posting a new issuance.
- [ ] Define the distinct pending grant origin and proposal path using existing Equity types, OCF validation, exact arithmetic and revision checks. Bind parties, recipients, terms, linked evidence, immutable version, commitments, signing receipts and final instrument. Define how to handle changed ledger revision, stale contact, prior proposal, changed evidence, duplicate completion, sealed content and unresolved authority. Keep posting under its existing separate approval.
- [ ] Give one valid and denied synthetic trace for each path. Specify how to extend the T79 link discriminator, preserve historical grants, scope all reads, prevent duplicates under races and verify the finished handoff through the actual Equity entry points. Check links and proposal consistency against docs/SECURITY.md.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Define exact grant evidence and proposal links before extending the review digest.

- todo — Trace T79 and the approved delivery decision through both handoffs.

- in_progress — Trace posted awards and pending proposals separately through the exact Equity operations and reviewed signing evidence.

- in_review — PR #623 at f39f5f1. Hosted run 52804675911 passed. Independent review assigned. Check both grant paths against the M2 packet and posting operations, the T79 review and the human approval rules.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #623. Require instrument signatures, an atomic approval check and a defined stale predecessor path.

- changes_requested — Fix 1 assigned at f39f5f1. Address all three findings with synthetic traces for multi-document coverage, concurrent approval and resubmission after ledger drift.

- in_review — PR #623 at f8d72f7. Hosted run 52813620329 passed. Independent review assigned. Recheck signature placement, the locked approval decision and an audited stale replacement without modifying ledger history.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #623. The reservation check also covers later references to a posted award.

- changes_requested — Fix 2 assigned at f8d72f7. Limit collisions to identifiers the batch creates. Preserve linked candidate checks and document a valid later award lifecycle operation.

- in_review — PR #623 at 3eedb99. Hosted run 52820619115 passed. Independent review assigned. Review the full grant contract including the distinction between OCF issuance and a later reference.

- in_review — APPROVE. Round 3 on PR #623. Round 3 approved. Posted evidence and pending standard grant candidates remain separate. OCF reservations distinguish identity creation from later references. Implementation pending.

- done — PR #623 squash-merged at 3f19265. Round 3 approved. Posted evidence and pending standard grant candidates remain separate. OCF reservations distinguish identity creation from later references. Implementation pending.

- done — Accepted ADR 0060 on 2026-12-30 after round 3 approval. A posted award can gain supplemental evidence. A pending grant still needs a separate human submission and Equity decision before posting.
