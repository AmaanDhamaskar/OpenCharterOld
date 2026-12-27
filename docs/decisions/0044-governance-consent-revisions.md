# 0044 Store exact pending Governance consent revisions

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T52 review](../reviews/tasks/M4-T52.md) |
| Task | [M4-T52](../tasks/M4/M4-T52-consent-approval-revisions.md) |

## Context

Signing needs the exact pending board written consent that Governance put
forward. Replacing or withdrawing it must stop pending signing effects while
preserving what earlier reviews and receipts referred to. M5 will use this
identity to link the completed consent to the company's Governance record.

## Decision

Establish one opaque, company-scoped approval and one consent subject at the
root of an append-only revision chain. A tenant-qualified predecessor key
preserves the approval and subject. Exactly one revision occupies each
position. The highest numbered revision defines the current state. An
administrator's exact live grant, locked under the company lock, authorizes
each append. Capture the grant version and database time with the revision.
Require a private 32-byte SHA-256 content commitment for a pending revision.
Use a new revision to withdraw it. A fresh human decision can renew the
consent on a new revision. Retain all earlier revisions.

Under the [storage contract](../signing-consent-storage.md), the requirements
and the review refer to the exact revision, and the signing service resolves
them independently under lock. A separate recorded administrator decision
authorizes sending. Each required director's signature confirmation produces
its own verified receipt. A future closure transaction needs both receipts
and successful finalization.

## Consequences

The chain gives Governance and signing the same stable identity and immutable
review references. The latest numbered row is the single source of truth for
eligibility, including after withdrawal. [T55](../tasks/M4/M4-T55-consent-requirements.md)
declares the exact director pair and source mode and count.
[T65](../tasks/M4/M4-T65-consent-source-versions.md) pins the complete set of
exact source versions, including a private SHA-256 binding of the exact
randomized authenticated ciphertext payload for each sealed upload.
[T66](../tasks/M4/M4-T66-consent-revision-commitment.md) defines the canonical
approval commitment and verifies the independently resolved bindings.
[T56](../tasks/M4/M4-T56-consent-review-links.md) links exact reviews and
assignments. Signing completion will reference the exact chain entry. M5 can
use the consent identity and closure receipt in the Governance record.
Sensitive content stays within the protected document and signing paths.

## Alternatives considered

A mutable status and head pointer require a separate check on every update
to prevent historical head reuse. An append-only chain provides a single
ordered history and allocates a fresh identity on every change. Agent and
Equity decisions store different authorities and have separate completion
semantics.
