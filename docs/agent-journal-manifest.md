# Agent journal manifest

Migration 04250 lets a trusted worker recover the ordered payload descriptors for an interactive
run after losing its receipts. It reads the existing encrypted journal in place. Events written
before the migration are available immediately. [Encrypted agent run history](agent-history.md)

Only `service_role` can call `read_agent_run_manifest`. Use the same company, actor, membership
ID and exact version, workspace, task, run ID and independently verified actor claims as for
`read_agent_run_events`. Preserve the membership version string at microsecond precision. Every
call checks the exact interactive run and validates current T08 membership, role, account and
session authority. Supply the verified `sub`, `role`, `is_anonymous` and `session_id` claims.
Keep bearer tokens outside the database call.

## Paging and final check

1. Start with `p_after_sequence = 0` and `p_through_sequence = null`. Choose a `p_limit` from 1
   to 100. The result is one row keyed by `company_id` and `run_id`. It reports `run_status`,
   `committed_last_sequence`, the selected `through_sequence`, `next_after_sequence` and
   `entries`. Each entry carries `sequence`, `payload_id` and `purpose` in ascending sequence
   order. The first call pins `through_sequence` to the head, including zero for an empty run.
2. Keep that prefix and use `next_after_sequence` as the exclusive cursor for each subsequent
   page. A null next cursor means the selected prefix is complete. An unpinned continuation,
   a negative or reversed interval, a prefix beyond the visible head, or an invalid limit fails
   with SQLSTATE `22023`. Each call reads the status, visible head and descriptors in one
   snapshot. Later appends may advance the reported head without changing the pinned entries.
3. After reading and authenticating the prefix, call once more with both sequence parameters set
   to the pinned prefix and `p_limit = 1`. An empty `entries` array and equal head and prefix
   confirm completeness at that snapshot. A greater head means the worker must account for the
   appended entries before resuming. A running or queued run can still change after the check.
   The status distinguishes those runs from succeeded, failed and cancelled runs. A terminal
   run may have an empty journal, and its descriptors still require live actor authority.

Use separate committed RPC requests for appends and manifest reads so a request cannot observe
its own uncommitted append. The manifest carries descriptors only. Fetch envelopes separately
with T08 and authenticate them against the exact company, run, payload ID and purpose before use.
Workers must verify descriptor continuity and retain current source and action authorization
when replaying history.

Migration 04250 adds no storage, settings or dependencies. SQL and documentation remain under
the repository's AGPL-3.0-or-later licence. Tests use synthetic fixtures in rollback transactions,
including a rollout check against a committed T08 fixture on disposable CI Postgres.
