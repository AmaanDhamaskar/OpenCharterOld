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

Verify the durable graph and journal result before calling the service-only
`settle_agent_decision_job` RPC from migration 05150. Use the same eight binding parameters
as the lineage read, followed by `p_outcome`. Request `intermediate` when lineage reports
remaining work, or `succeeded` when the verified result can finish the run. The database
rechecks the same claim, action, decision, grants and fence under the run lock. An approval
must have a committed execution receipt or have expired before it can be settled.

For `intermediate`, the RPC releases T77 ownership and completes this T30 job in one
transaction. Separate calls leave an interval in which a sibling can acquire ownership and
still see the first job as unfinished. With atomic settlement, a sibling can acquire the run
after commit and see the first job complete. For `succeeded`, the RPC uses T77 to finish the
run and its current job in one transaction when no sibling job or eligible undecided action
remains. T77 continues to deny ownership on terminal runs. T68 can recover receipts already
committed on succeeded runs.

A stale outcome is rejected with SQLSTATE `55000` before either write. Reread the exact
lineage under live ownership and verify the durable result required by the fresh outcome
before retrying. A lost reply can leave the job complete and the invocation released.
Repeating the old call then fails its lease check. Retries must use verified state and a
current owner.

T30 cancellation of a sibling decision job shares the settlement run lock, including when
the sibling's reviewer loses authority. If cancellation commits first, settlement reads the
sibling as cancelled and excludes it from remaining work.

An undecided replacement that expires without a human decision produces no decision job.
The locked lineage read excludes replacements that have already expired. A replacement can
also expire after that read, including before an intermediate settlement commits. If there is
no sibling, no worker wakes up to finish the run. The run stays active for separate
reconciliation, without a synthetic approval, rejection, receipt or journal entry. An expired
job lease or invocation fence requires a fresh, authorized claim and owner before settlement.

No environment variables, dependencies or licences change. The repository uses AGPL-3.0-or-later.
Run the rollback fixtures through `pnpm test:db` on isolated Supabase and run
`bash scripts/db/agent_run_authority_race.sh --decision-settlement` for separate connections.

[Lineage migration](../supabase/migrations/20261201004910_agent_decision_lineage.sql) ·
[Settlement migration](../supabase/migrations/20261201005150_agent_decision_settlement.sql) ·
[Rollback tests](../supabase/tests/agent_decision_lineage.sql) ·
[Job history](agent-job-history.md) · [Invocation ownership](agent-invocations.md)
