# Closure receipts for interactive history

Migration 05220 gives the private history worker a read of the action lineage for one
registered Compliance closure. The initiating actor can return in a new live session
with the exact original grant, including its microsecond-level version. The original
session remains part of T105 registration provenance. A review or decision stays
attributable to its own actor after their session ends or grant changes.

## Verify a receipt

First verify the current viewer's bearer and recover the T104/T124 projection under
the T105 binding. Call `read_agent_history_action_receipts` in a separate PostgREST
request with the worker service role. Supply the verified viewer claims, registered
company, run, request, actor and grant, and the root proposal's action, obligation,
revision and exact evidence version from the authenticated projection. Keep UUIDs
and precise timestamp strings intact.

The result has `company_id`, `run_id`, `request_id` and the ordered `actions` array.
The first action matches the registered request. Each edit points to its immediate
replacement. All steps keep the same originating run, grant, effect and obligation
revision. The worker gets at most 32 actions, with an exact eligible nonprivileged
Compliance document and version for each. A missing or ineligible step, mismatched
review, missing continuation job, incorrect execution binding or longer chain
withholds the full result with SQLSTATE `42501`.

Each action includes its proposed obligation and evidence, proposal window and
current receipt status. Where present, it includes its decision's review, decision
ID, deciding actor and timestamps, the replacement action ID, and the continuation's
job ID and stored status. Unused fields are null. The job state is separate from
the action outcome. A rejected or edited decision remains attributable while its
job is queued, leased or settled. A live undecided proposal is pending. An expired
proposal or unexecuted approval is expired unless the run or job was cancelled.
An unresolved action whose run failed or whose obligation is no longer open at its
proposed revision is unavailable. The historical proposal revision remains in the
receipt to check against the journal.

Report execution only when an exact T26 execution row matches the approval and the
completed obligation at the incremented revision, with the same evidence, approver
and completion time. `execution_id`, `executed_at` and
`executed_obligation_revision` identify this effect. The execution is recoverable
after the approval expires or the run settles. The worker checks the exact T92
decision/job identity and T26 result from the root journal or the independently
authenticated replacement result against the matching row. A T124 projection and
these receipts stay private until T106 completes its current resource, journal-head,
authority and confirmed audit checks.

## Deployment and verification

Apply migration 05220 after 05210. Use the existing commit-only PostgREST gateway and
worker service credential. The receipt call makes no writes and acquires no
invocation or job lease. It returns no session or lease identifiers, document
contents, or unrelated reviews. T100 and T114 retain their own authorization.
Database tests run on isolated Supabase and roll back their fixtures.
The change adds no configuration or dependencies and uses AGPL-3.0-or-later.

[T105 history access](agent-history-access.md) ·
[T104 history projection](agent-history-projection.md) ·
[T92 decision continuation](decision-continuation.md) ·
[Rollback tests](../supabase/tests/agent_history_action_receipts.sql)
