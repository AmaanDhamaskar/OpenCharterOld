# 0060 Equity grant signing handoffs

| Field      | Value                                                  |
| ---------- | ------------------------------------------------------ |
| Status     | proposed                                               |
| Date       | 2026-12-30                                             |
| Decided by | Orchestrator review pending                            |
| Task       | [M4-T89](../tasks/M4/M4-T89-signing-grant-contract.md) |

## Context

M2 prepares a signing packet from an issuance already present in the
ledger. SIG-8 also calls for a completed pending grant to supply a
candidate transaction. The two origins have different identities,
evidence and effects. Signing also has an independent delivery decision
for the exact immutable review.

## Decision

- Use the exact M2 packet, original issuance row and original holder
  for an already posted grant. Bind current authoritative signer
  contacts, representative authority, instrument and separate corporate
  consent versions. Append one supplemental signed evidence link on the
  original award after verifying standard completion.
- Freeze a pending grant origin and current ledger selection before
  signing. Use the existing native issuance builder and OCF validation.
  Successful standard completion makes one immutable candidate available
  for an authorized human's separate Equity submission, with the
  signed Vault instrument and original corporate consent. Preserve the
  candidate's origin, review and committed receipt links. The existing
  Equity approval and atomic posting operations authorize ledger entry.
- Extend T79 with one link discriminator for each grant origin. Apply a
  versioned encoding and compare independently loaded, tenant-scoped
  projections and commitments. Require the T95 send decision and live
  source, contact and authority checks through completion. Serialize
  evidence links and proposal reservations with Equity and signing state.
- Limit linked Equity use to standard signing. The signing service can
  verify and deposit the exact standard final instrument under Equity
  Vault controls. Sealed content stays within the existing browser
  confidentiality boundary.

## Consequences

Historical packets and posted evidence retain their reviewed sources.
Incomplete, stale or unresolved evidence keeps the handoff ineligible.
Exact retries recover committed evidence or proposal receipts without
duplicating the effect. The initial profile covers original options and
direct restricted stock for pending issuance. Existing M2 posted packet
eligibility applies to posted awards.

See the [handoff contract and verification traces](../signing-grants-handoff.md),
[signing authority decision](0027-signing-boundaries.md) and
[review commitment decision](0054-signing-review-commitment.md).
This documentation adds no runtime settings, dependencies or licence
changes.

## Alternatives considered

A common completion-to-proposal path would introduce a second issuance
candidate for an existing award. Updating an earlier Equity proposal
would break the binding between its recorded decision and reviewed
evidence. A pair of typed origins preserves both authoritative records.
