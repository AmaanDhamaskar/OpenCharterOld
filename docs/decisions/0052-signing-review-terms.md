# 0052 Store immutable signing review terms

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T77 review](../reviews/tasks/M4-T77.md) |
| Milestone | M4 |
| Task | [M4-T77](../tasks/M4/M4-T77-review-terms.md) |

A review binds its expiry, access disclosure, policy versions and the exact
administrator who reviewed it. Sealed signing also needs an exact
administrator principal for private assembly. Delivery requires its own
human decision.

Add private append-only terms keyed by the exact existing review. Use
tenant-qualified keys for the envelope, both review identities, policy
versions, historical membership reservations and any Governance consent
link. A review retains the applicable policy definitions and retention
period as policy evolves. Use the existing review retirement watermark and
the T56 link contract. At Read Committed, acquire the company lock, lock
all applicable memberships in ID order and recheck the full UTC version
and authority before use.

A review with absent, expired, replaced or stale terms is ineligible. A
completed review can still support a scoped release or closure while it
remains current and meets that operation's independent authority checks.
Keeping terms private and immutable permits historical audit. The future
review and authorization services apply the
[transaction and eligibility contract](../signing-review-terms.md).
