# 0042 Share challenge budgets across credential replacements

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T42 review](../reviews/tasks/M4-T42.md) |
| Task | [M4-T42](../tasks/M4/M4-T42-guest-limits.md) |
| Related | [ADR 0034](0034-guest-credentials.md), [guest storage contract](../signing-guest-storage.md#shared-challenge-limits) |

## Context

Resends, replacement invitations and new sealed confirmation attempts each
create a challenge with its own five-failure limit. A shared budget keeps the
number of codes sent and code comparisons bounded for the reviewed recipient
even when those credentials change.

## Decision

Each exact company, envelope, immutable review and assignment gets these
independent limits:

| Operation | Maximum in a rolling window | Cooldown |
| --- | ---: | --- |
| Challenge issuance, including resends | 3 in 15 minutes | 60 seconds from the last recorded issuance |
| Eligible failed code comparisons | 10 in 30 minutes | None |

A recorded timestamp ages out at exactly its window length. Issuance resumes
when both the cooldown and the rolling budget permit it. Verification can
resume when one failed comparison ages out and the current challenge and live
authorization still permit it. Three issuances allow the original code and two
replacements in the window. Ten failures allow two full five-failure challenges
across all purposes and attempts, after which the shared gate stops code
comparisons even on a fresh challenge.

Serialize both budgets on the existing reviewed assignment row. Acquire
relevant credential locks in the documented order and use the database clock
after locking. Meter initialization and event changes are transactional.
Keep at most two rows per assignment and fixed-size timestamp and operation
UUID arrays. A new charge compacts the corresponding array to its active
events. A dormant assignment can retain its last bounded set of events, which
age out when next consulted. Store no raw credentials, codes, mailbox addresses
or IP addresses.

## Retry and recovery

A denial leaves the recorded timestamps intact. Restore capacity through
elapsed time and issue fresh credentials after the normal authority checks
when the earlier credential has expired. Replacing credentials or retrying
a denied operation does not move the window. There is no budget-reset control.

Keep an internal operation UUID stable when retrying the same transaction.
Previously committed UUIDs return a duplicate outcome within that budget's
window and spend no additional slot. Rollback leaves a charge available for
retry. Recover an ambiguous commit by checking its exact durable credential
transition. Apply normal replay, authority and expiry checks before every
operation, including after the meter's duplicate window has elapsed.

The separate deployment ingress controls still apply to every request. The
shared budget complements the five-failure challenge cap. The later service
owns live authority, code comparison, delivery and the generic response.

## Configuration and licensing

These are fixed database defaults. This decision introduces no setting, external
service, dependency or licence change. The repository remains AGPL-3.0-or-later.
