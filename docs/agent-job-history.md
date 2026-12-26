# Leased agent run history

Migration 04900 lets the worker recover and append to the encrypted journal for an enrolled
sweep or a recorded decision on a Compliance closure. The worker uses the exact T30 lease and
T77 invocation for the run. A job grants access only to that run's encrypted events and
descriptors through these routines. [Interactive history](agent-history.md) continues to require
a live verified user session.

## Required binding

Call the service-only RPCs under the [T78 invocation guard](agent-invocation-guard.md). Each
request includes these arguments from the committed claim and verified invocation.

| Arguments | Source |
| --- | --- |
| `p_company_id`, `p_run_id`, `p_job_id`, `p_lease_token` | The exact [T30 claim](decisions/0021-agent-queue.md) for the worker's configured company. |
| `p_invocation_id`, `p_fence` | The active [T77 invocation](agent-invocations.md) and its private fence. |
| `p_action_id`, `p_decision_id` | The exact action and decision from the [T68 resolution](agent-decision-jobs.md). Pass both as SQL null for sweep jobs. |

The supported sweeps are Equity Record integrity and Compliance deadlines. The locked
[T83 enrollment](sweep-job-authority.md) must still match the run's schedule, version, detector,
workspace, grant and eligible account. Pausing or replacing an enrollment invalidates its old
bindings even when a job's lease has time remaining.

Decision history requires an `action_resume` job for the exact recorded closure decision. The
originator and the reviewer must still have their recorded grants and eligible accounts. Both
browser sessions can end. The worker may read the run's existing encrypted prefix to recover
the exact continuation. It may append `checkpoint` and `output` events for that decision. The
three RPCs grant storage access only. Any execution still requires the exact T26/T68 execution
path and T15 approval. Rejection, edit and an expired approval can be journaled as outcomes.

An edited action and its replacement have separate decisions and leases. Verify the original
graph pause against the exact decision before supplying a resume value. Handle a replacement's
independent decision without answering the original pause. Use
[atomic settlement](decision-lineage.md#settle-the-current-job) after journaling the outcome.
This keeps the run open for a sibling job or a replacement awaiting its own review and decision.
Either delivery order shares the same run's ordered journal. Terminal runs cannot use these
history RPCs. T68 retains its existing receipt recovery for a succeeded run. [Graph continuation](agent-interrupt.md)

## Journal operations

| RPC | Additional arguments and result |
| --- | --- |
| `append_agent_job_event` | `p_sequence`, `p_payload_id`, `p_purpose`, `p_envelope`. Returns the T08 metadata receipt. |
| `read_agent_job_events` | `p_after_sequence`, `p_limit` (1 to 4). Returns ordered T08 events with their encrypted envelopes. |
| `read_agent_job_manifest` | `p_after_sequence`, `p_through_sequence`, `p_limit` (1 to 100). Returns the same pinned prefix and descriptors as T59. |

The database derives the event actor from the run. Appends use consecutive sequences and the
same T08 envelope validation and company-scoped payload UUID reservation. A retry under active
authority supplies the same sequence, payload UUID, purpose and sealed envelope and receives
the original receipt. Sweeps can append the existing T08 purposes. Retention and RLS continue
to apply to the existing journal.

Read the [T59 manifest](agent-journal-manifest.md) in separate committed requests to recover
and confirm the complete prefix. Authenticate each envelope against the exact company, run,
payload ID and purpose using the existing signing helpers. Keep the service credential, lease
and fence in the private transport. Give replayed data only to the verified sweep or decision
continuation. Current permissions still govern resource reads, model calls and effects.

Every call checks the live binding under the same database locks as the protected operation.
The database rechecks the earlier of lease and invocation expiry after the journal work and
rolls back an append if that deadline elapsed. Finish the job only after verifying the required
journal writes through separate requests. On loss of authority, recover with a fresh qualifying
claim and invocation.

The migration adds no storage, environment variables or dependencies. Use the existing worker
service credential, read committed transactions and server-side `APP_ENCRYPTION_KEY`. The SQL,
documentation and existing signing package are AGPL-3.0-or-later. The isolated `pnpm test:db`
suite uses fictional rollback fixtures. [Database tests](../supabase/tests/agent_job_history.sql)

## Concurrent verification

The hosted verification workflow runs `bash scripts/db/agent_run_authority_race.sh --job-history`
against the pinned Supabase PostgreSQL image after applying the migrations through 04900.
A live interactive session and a leased Compliance closure continuation share one sequence on
the same run. The tests hold the first append open until PostgreSQL reports a blocked writer.
They check the original receipt on exact retry, reject a competing payload at the committed
sequence, and allow the waiting writer to use the sequence when the first append rolls back.

A bounded manifest keeps its original prefix when the committed head advances. A separate
invocation expires while waiting on a company-scoped payload UUID reserved on another run.
Releasing that reservation by rollback lets the waiting append reach the expiry check, and
the journal retains only the previously committed events. The earlier 04200 to 04250 upgrade
check runs separately.

The harness requires local Docker and the pinned image. It uses a network-isolated container
and fictional fixtures. The harness and fixtures are AGPL-3.0-or-later and add no dependencies
or application settings.
