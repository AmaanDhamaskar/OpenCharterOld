# Agent model budget

The private worker reserves the full cost of one bounded provider attempt before any network
I/O. It uses the input, output and USD micro bounds calculated for the exact request and route.
One USD micro is one millionth of a US dollar. Reservation maxima are positive integers. A
complete report can settle at zero tokens and zero cost.
[Worker model settings](agent-model-settings.md) · [Per-call usage](agent-usage.md)

## Authority and limits

Only the trusted worker can execute `reserve_agent_model_call` and `settle_agent_model_call`
under `service_role`. Both require the company, actor, membership ID, exact membership version,
workspace, task, run ID and call ID. The worker independently verifies the user's token and
supplies only the same claims used for interactive history. Pass the membership version string
unchanged to preserve microseconds. Both operations require the live grant, account and session
and a queued or running interactive run. Legacy runs without an exact task and scheduled runs
require their own authority paths. [Interactive run history](agent-history.md)

Use the configured run input, output and cost limits and the company monthly ceiling on every
reservation. The first successful reservation fixes the three limits for that run and the company
ceiling for that UTC calendar month. Configuration changes take effect for new runs and, for the
company ceiling, at the next UTC month. Workers serving the same company need a consistent
ceiling. Run limits include settled and outstanding charges. The monthly balance includes
settled and outstanding costs for all runs in the company.

The company row serializes budget operations before membership, Auth and run locks. The
database chooses the UTC month after acquiring those locks. The reservation stores that month
permanently. Settling after rollover adjusts that original month. An outstanding reservation
continues to count against the run's limits across months.

## Worker protocol

1. Generate an internal call UUID for the single planned attempt. Reserve with its maximum
   input and output counts and cost. Only a committed matching receipt with `created = true`
   and `state = 'reserved'` authorizes provider I/O. If the reservation response is lost, retry
   the exact arguments to recover the original reservation date and month. An existing receipt
   has `created = false` and reports the current call state. Conflicting reservation parameters
   fail. An attempt with an unknown send outcome keeps its full charge.
2. For complete verified usage, submit `reported` with the three actual charge values computed
   by the usage helper. Values within the reservation produce `settled` and release any unused
   amount. A report above any of the three reserved amounts produces `halted`, charges all
   three reserved maxima and halts new reservations on that run and in the call's original
   company UTC month.
3. Submit `uncertain` with all three reported values null for timeouts or missing usage.
   The result is `retained` and charges the full reservation. Submit `invalid` with those
   values null when the usage helper detects malformed or inconsistent usage. The result is
   `halted` with the same full charge and the same run and company-month halts. Existing
   calls can still be recovered or settled while their runs and authority remain active.
4. Reuse the exact outcome and reported values to retry settlement. The original settlement
   time and charge are returned, with one counter update. A different result conflicts.
   Settle while the run is active. If the worker crashes or loses authority, an outstanding
   reservation keeps consuming its full allowance. Outstanding reservations have no automatic
   expiry or refund.

A company-month halt blocks new reservations for every run in that company even if the recorded
balance has room below the ceiling. Settlement preserves the halt when earlier reservations
release unused amounts. A report received after rollover can halt the month in which the call
was reserved. Other runs can reserve under the new month's ceiling, and the affected run stays
halted. Review the provider's billing and the route's configured bounds and prices after a halt.

The private tables use RLS and deny direct access, including for `service_role`. They contain
identifiers, dates, counts, charges and outcomes. Keep prompts, provider payloads, credentials
and user tokens outside the billing RPCs and storage.

Migration 04200 adds no dependencies or configuration variables. The SQL tests use rollback
fixtures. The synchronized race runs two connections against a disposable local Postgres
container and verifies that only one reservation can consume the last available balance.
