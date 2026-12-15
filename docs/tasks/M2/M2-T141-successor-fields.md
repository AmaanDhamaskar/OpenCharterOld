# M2-T141 Enter successor and balance stock for lifecycle proposals

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T141-successor-fields |
| Base | milestone/M2 |
| Depends on | T121, T129 |
| Requirements | EQ-2, EQ-4, EQ-5, EQ-6, EQ-7 |
| Security-sensitive | yes |

## Goal

Let a user enter resulting stock and retained stock lots through named fields for common exercises, conversions, transfers and partial retirements.

## Scope

Route-independent components in apps/web/components/equity/successor-fields, their server parser under apps/web/lib/equity/successor-fields, associated tests and docs/equity-successor-fields.md. T34 owns mounting, source event controls, advanced results, authorization, evidence and submission. Do not edit routes, shared components, shared builders or packages.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide keyboard-accessible, labelled controls for one resulting stock issuance and an independent optional balance issuance. Bind each to its event date. Support the explicit identifiers, holder, class, custom certificate ID, exact quantity, price, currency, exemptions and applicable required OCF fields. Never infer contractual terms. Show unambiguous identities for same-named or unusual holders and classes.
- [ ] Parse the bounded form strictly on the server against supplied authorized choices. Reject duplicate, invalid or unknown inputs, preserve exact amounts as strings and validate each resulting OCF issuance with the pinned schemas. No arithmetic or mutations.
- [ ] Test rendered controls and strict parsing with adversarial and high precision values. Pass at least one valid exercise or transfer through the actual T121 builder. Document the contract and unsupported cases for T34. T34 runs the mounted browser test.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T121 expects complete OCF issuances for successor and balance stock. Split the controls from the T34 transaction and review flow.

- in_progress — Assigned separate stock result and balance controls with strict parsing and T121 integration tests.

- in_review — PR #232 at 857149a. Hosted run 49571488278 passed. Independent review assigned for exact authorized choices, pinned schema validation and a partial transfer through T121.

- changes_requested — Review 1 requests multipart-safe legend field names and rejection of both cross-slot identifier collisions. Fix queued. T143 tracks the unrelated vault sign-out timeout.

- changes_requested — Fix 1 assigned on PR #232 at 857149a for multipart round trips and cross-slot ID conflicts. Preserve multiline exemption descriptions in the form.

- in_review — PR #232 at ade3cf6. Hosted run 49579460154 passed. Round 2 assigned for multipart legend IDs, newline preservation through 4,096 UTF-16 units and four-way identity disambiguation.

- in_review — APPROVE. Hosted run 49579460154 passed. Multipart legend IDs, multiline exemptions and object and security collisions verified. Transfer yields 9,007,199,254,740,993 resulting shares and 7 retained.

- done — PR #232 squash-merged at 99b5a8f. Multipart legend IDs, multiline exemptions and object and security collisions verified. Transfer yields 9,007,199,254,740,993 resulting shares and 7 retained.
