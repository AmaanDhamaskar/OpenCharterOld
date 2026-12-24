# Leased decision lineage

Migration 04910 adds `read_agent_decision_lineage` for the private decision continuation in
T92. The worker supplies the exact company, run, job and live lease from the T30 claim, the
invocation ID and fence from T78, and the action and decision from T68. T55 checks the live
ownership, exact originator and reviewer grants and accounts, and job identity. Both browser
sessions may end while those grants remain valid. The RPC requires service-role access and
read committed isolation. It accepts only decision jobs.

## Verify the original pause

Read the lineage after acquiring and verifying ownership. Compare the company, run, job, action
and decision in `decision` with the trusted claim and T68 resolution before using the result.
The RPC follows each immutable T14 edit decision back to the root in the same company and run.
Every step preserves the originating actor and grant, effect and obligation revision. The
database checks each selected evidence version and the current edit's immediate replacement
for nonprivileged Compliance eligibility. The original request and evidence remain available
after a replacement expires, is rejected or executes.

The response contains these fields.

- `decision` is the exact T68 resolution, including the current action, review, decision, status,
  immediate replacement ID for an edit, and execution ID when a receipt has committed.
- `actor_id`, `membership_id` and `membership_updated_at` come from the original run binding.
  Preserve the full timestamp precision.
- `root` contains the original `action_id`, `request_id`, evidence document and version IDs, and
  proposal and expiry timestamps. Combine these fields with the company, run and original grant
  to match the authenticated graph pause.
- `effect`, `obligation_id` and `obligation_revision` are shared by the root and any replacements.
  The top-level evidence document and version IDs belong to the current action. Use those
  coordinates, the approver, review and decision, and the T68 execution ID to verify the exact
  T26 receipt. A closure receipt records the incremented obligation revision.
- `has_remaining_decision_work` reports whether a different decision job is queued or leased on
  the run, or an undecided action on the run is still eligible for review. This includes a
  replacement awaiting its first decision and jobs that still need to journal a committed
  execution, rejection, edit or expired approval. An expired undecided replacement has no
  decision job.

Resume the authenticated pause only with the root action's own decision. Treat an edit as
terminal for that action. For a different action, use its own job and decision to verify and
journal the independent result. T68 and T26 retain responsibility for execution and receipt
confirmation. Keep all credentials, session identifiers, lease tokens and invocation fences
inside the private worker transport.

## Settle the current job

When the current outcome is durable, reread lineage under the same live ownership before
settlement. If `has_remaining_decision_work` is true, release the invocation through T77 and
complete only the current job through T30. The run remains available when the other job arrives,
regardless of claim order. A false value describes the locked database snapshot. T92 must also
verify the required graph and journal outcomes before requesting terminal success. T77 still
denies new invocations on terminal runs, and T68 retains receipt recovery on succeeded runs.

This read makes no queue, journal or effect writes. A bad or expired binding or ineligible
evidence yields an unavailable result. Recover only under a new valid claim and invocation.
No environment variables, dependencies or licences change. The repository uses AGPL-3.0-or-later.
Run the rollback fixtures through `pnpm test:db` on isolated Supabase.

[Migration](../supabase/migrations/20261201004910_agent_decision_lineage.sql) ·
[Rollback tests](../supabase/tests/agent_decision_lineage.sql) ·
[Job history](agent-job-history.md) · [Invocation ownership](agent-invocations.md)
