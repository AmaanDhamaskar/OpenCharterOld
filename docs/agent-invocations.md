# Agent run invocations

Migration 04651 gives workers one expiring invocation per company and run. Interactive requests and
distinct jobs for the same run share the slot. The migration keeps the original T07 session ID on
new interactive runs. Existing runs have no verified original session provenance for this RPC.
Existing reads, encrypted history and T30 and T68 operations continue to use their own checks.

## Worker calls

1. Resolve the trusted company and run. For an interactive route, verify the user's access token
   independently and pass its claims as `p_verified_claims`. The database matches the original
   Auth session and exact membership recorded at run creation, and checks the current account,
   role, workspace and task. For background work, pass the exact T30 `p_job_id` and
   `p_lease_token`.
2. Create a fresh, random UUID `p_fence` for the invocation and keep it in worker memory. Call
   `acquire_agent_invocation`. A successful response contains the company, run, optional job,
   database-issued `invocation_id` and absolute `expires_at`. A retry with the same fence and
   authority can recover the same still-active acquisition. That retry cannot extend its deadline.
3. Call `verify_agent_invocation_timed` in a separate request before graph dispatch. Supply the
   returned ID, the fence and the same authority. Confirm the company, run, job, ID and deadline
   and calculate the remaining time as described below. Recheck at sensitive boundaries, stop on
   lost authority or an elapsed deadline, and cancel in-flight work within that deadline. An
   expired slot can be replaced with a new invocation ID.
4. Use `release_agent_invocation` when work pauses at a durable checkpoint or needs a retry.
   The run stays running and its journal stays available through the existing authorization paths.
   Settle a background job through T30 after releasing the invocation. Use
   `finish_agent_invocation` after the final result is durable to set the run to `succeeded`,
   `failed` or `cancelled` and release ownership. With a job-backed invocation, that call also
   settles the exact T30 job in the same transaction. Success completes the job. Failure or
   cancellation fails the job. Failure and cancellation return SQLSTATE `55000` while another
   decision job on the run is queued or leased, including a lease awaiting expiry recovery.
   Release the invocation for retryable work. To settle a durable decision outcome, use the
   [atomic decision settlement RPC](decision-lineage.md#settle-the-current-job). It rechecks
   remaining decision work before releasing or finishing the run.

## Worker deadlines

Migration 04670 adds the service-only `verify_agent_invocation_timed` RPC. It accepts the same
arguments as `verify_agent_invocation` and returns the same ownership fields plus `server_now`,
a PostgreSQL `clock_timestamp()` sample taken after the ownership and authority checks. If
`expires_at` has elapsed by that sample, the RPC fails with SQLSTATE `P0002`. Workers that need
only ownership verification can still call `verify_agent_invocation` for the original reply.

T78 should record a monotonic time immediately before sending each verification request. After
validating the ownership fields, parse `expires_at` and `server_now` as finite timestamps with
explicit offsets and retain their fractional precision. Subtract `server_now` from `expires_at`
and round the duration down to the timer's resolution. For millisecond timestamps converted
before subtraction, round the expiry down and the sample up. Reject malformed timestamps,
nonpositive durations and any cutoff already reached when the reply arrives.

Add the duration to the monotonic time recorded before sending. That anchor charges both
outbound and return network delay against the remaining lifetime and avoids dependence on the
worker's wall clock. The verified `expires_at` incorporates any earlier Auth session or job
lease cutoff. Apply any earlier verified access token or request deadline as well. On recheck,
keep the earlier of the existing monotonic deadline and the new cutoff for the same invocation.
A later sample cannot extend the worker deadline.

## Authority and recovery

Each call uses the worker service role and read committed isolation. Locks follow existing
authority order through company, membership, account, interactive session or T30 run and job.
Both paths serialize on the exact run before checking the invocation slot. The database clock
bounds the slot to 120 seconds and to the earlier T30 lease or interactive session expiry.
The worker must also honor the verified access token and its own request deadline.

T14 reviews and decisions lock the originating run before the obligation, evidence and action.
A decision that commits first queues its continuation before the worker can check for unsettled
jobs. If failure or cancellation commits first, the review or decision returns SQLSTATE `P0002`.
Queued, running and succeeded runs remain eligible for T14 decisions and T68 continuation jobs.

The private slot holds tenant and run IDs, a random invocation ID, the owner session or job
attempt, an expiry and the SHA-256 digest of the worker's fence. The migration uses the same
PostgreSQL UUID and digest functions as T30. Releasing or finishing requires both the live
invocation ID and its fence, so an older response cannot affect its replacement. Losing the
underlying authority stops use of the slot. A crashed worker's slot clears for reuse at expiry.

T55 can use `opencharter_private.lock_agent_invocation` inside a protected write transaction and
recheck the fence after downstream waits. T55 still checks its own job kind, enrollment, decision
and encrypted history constraints. Interactive history retains its live session requirements.
T68 still resolves the exact decision and enforces approval before an effect. Its existing
receipt recovery works on a succeeded run. T77 rejects new graph invocations for terminal
runs, and its state updates leave journal entries, decisions and receipts intact.

The invocation migrations add no configuration keys or dependencies. Code uses the repository's
AGPL-3.0-or-later licence. Run the rollback suite on isolated local Supabase with `pnpm test:db`.
The hosted job also runs the separate-connection tests in a disposable PostgreSQL instance.
[Ownership migration](../supabase/migrations/20261201004651_agent_run_invocations.sql) ·
[Timing migration](../supabase/migrations/20261201004670_agent_invocation_server_time.sql) ·
[Rollback tests](../supabase/tests/agent_run_invocations.sql) ·
[T30 queue](decisions/0021-agent-queue.md) · [T68 decision jobs](agent-decision-jobs.md)
