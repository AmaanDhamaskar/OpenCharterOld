# Worker invocation guard

Create `createAgentInvocationGuard(env)` in the private worker. The factory
returns `null` until the worker's Supabase configuration and gateway verification
are present. Pass its `interactive` function as `exclusive` to the
[interactive checkpoint invoker](agent-checkpoints.md). Use its `job` function
with the full claim from the [T30 poller](decisions/0021-agent-queue.md).
Supply the current initiating bearer and original run for interactive work, or
the service-role claim for the poller's configured company. Pass the caller's
abort signal to either function.

The worker independently verifies the interactive bearer with Supabase Auth.
T77 checks its original session and current grant against the selected company
and run. For a job it checks the exact live lease. T77 issues one grant for
the run across both paths. The guard calls
[`verify_agent_invocation_timed`](agent-invocations.md#worker-deadlines) before
dispatch and on every owner check. This separate request verifies the exact
company, run, job, invocation ID and expiry and samples PostgreSQL time after
the ownership checks. A conflicting or ambiguous grant fails closed. A lost
acquisition reply leaves the slot available for recovery at its database expiry.

The callback receives a signal and a current-owner check. Use the signal for
all in-flight work and call `verify(signal)` at sensitive boundaries. The
checkpoint invoker checks ownership around journal work and decision lookup and
before graph dispatch. The signal aborts on the caller's cancellation, elapsed
deadline or failed verification. The guard subtracts the database sample from
the earliest of the verified invocation, access token or job lease expiry and
rounds down to milliseconds. It adds that duration to the worker's monotonic
time before each verification request to account for time in transit. It
rejects a cutoff already reached by the time the reply arrives and keeps the
earliest cutoff across rechecks, including the worker's 120-second bound.
The guard limits each request to ten seconds and checks local deadlines again
when control returns to the worker. A changed database expiry requires a fresh
invocation.

The guard waits for the callback to settle. It checks ownership again before
releasing it, including after a failed append. Release leaves a paused or
retryable run available for recovery. A caller can supply a fourth argument,
a trusted function that selects `succeeded`, `failed` or `cancelled` from
the callback result. Select a terminal status only after the result and required
journal events are durable. Finish atomically settles the exact job when the
owner is job-backed. Ordinary jobs use T30 for any independent queue
settlement after an acknowledged release. Decision jobs use the dedicated
handoff below. Failed or cancelled finish can be denied if other decision jobs
still need the run. A deadline, lost grant or unconfirmed cleanup
ends the operation with an error. Recover from durable state using fresh
authority. An old owner cannot release or finish after replacement.

The invocation fence, interactive bearer and job lease token stay within the
worker's private transports. The guard supplies only invocation ownership. Read
and model operations still use their current grants, and resumed decisions still
require [T68's exact decision and execution checks](agent-decision-jobs.md).
Recorded approval and the fenced T68 execution path remain mandatory for
effects. A terminal run cannot acquire a graph invocation. T68 receipt recovery
continues through its existing path.

## Private leased journal handoff

While a supported job callback is active, trusted worker adapters can call
`guard.jobJournal(ownership)` with the callback's original ownership object.
Give that request function to the T98 journal adapter. Pass only the existing
`signal` and `verify` contract to graph code. An interactive owner, copied owner,
released owner or owner from a different guard cannot obtain the request.

The function takes a request with `operation` and `args`, followed by the
caller's abort signal. Use `read`, `manifest` or `append` and supply only that
operation's [journal arguments](agent-job-history.md#journal-operations). The
guard supplies the company, run, job, lease, invocation and fence. For action
continuations, the worker resolves the immutable action through T68 and checks
it against the claimed decision. Only checkpoint and output appends are allowed
for those jobs. Sweeps send null action and decision identifiers.

The operation verifies ownership before dispatch and after its reply. Append
inputs and read replies must use the canonical T08 Base64URL envelope encoding.
T98 owns envelope authentication and recovery limits. A lost append reply is
ambiguous. T98 must use separate committed manifest and event requests to
confirm the exact journal event before reporting success or enabling terminal
settlement.

Await every journal request before returning from the job callback. If the
callback returns with an outstanding request, the guard cancels local ownership
and leaves the database slot to expire without releasing or finishing the run.
A request retained after the callback settles cannot dispatch. There is no
additional configuration or dependency.

## Private decision handoff

Use `guard.decisionJob(claim, signal, work, durableResult)` for a claimed
`action_resume` job. In `work`, call `guard.decisionLineage(ownership, signal)`
with the original active ownership object. The guard resolves T68 under the
exact lease and binds the selected action and decision to the T101 request.
It checks both responses against one another and verifies ownership before and
after each request. The frozen lineage contains the original pause identity,
exact originating grant, and separate current decision and evidence identities.
The transport keeps the lease token, fence and service credential private.
Use the original action's decision to resume its pause. A replacement requires
its own decision and receipt verification.

The trusted worker supplies `durableResult`. It runs after the job callback
returns and must return that invocation's latest lineage object only after
the worker has confirmed the required graph result and journal records in
durable storage. An approval requires a verified committed execution before
it can be completed. A copied or superseded snapshot cannot select settlement.
The callback still passes only its signal and owner check to graph code.

The guard selects `intermediate` when the verified lineage shows remaining
decision work, and `succeeded` otherwise. T107 rechecks the same job, decision,
fence and remaining work under the run lock. Intermediate settlement releases
the invocation and completes the current job in one transaction. Final
settlement also succeeds the run. The guard returns `{ result, settlement }`
with the committed outcome. A selector that returns `undefined` yields
`released` and leaves the lease available for retry. A decision job cannot use
the generic invocation finish selector.

Await all protected requests before returning from the callback. On a stale
snapshot or ambiguous settlement acknowledgement, the guard reports
`AGENT_INVOCATION_UNAVAILABLE` and ends local ownership. Recover the result
through committed state using fresh authority. If the transaction rolled back,
the old invocation expires under the existing deadline and lease recovery rules.
[Decision lineage and settlement](decision-lineage.md)

## Disposable gateway coverage

`pnpm test:e2e:auth` runs the production guard against the loopback Supabase
stack before the browser scenarios. The hosted `verify` workflow runs this
check alongside the vault and Compliance probes. A confirmed synthetic account
registers interactive runs through T07 and enrolls a sweep through T71. The
T83 producer creates the scheduled run and the worker claims its job through
PostgREST. Each authority path tests overlapping guard instances, live owner
verification, release and reacquisition, terminal finish and replay denial.
The sweep probe appends a synthetic envelope and confirms its committed
descriptor and event through a fresh invocation. Separate synthetic runs test
the raw release and finish RPCs with `Prefer: tx=rollback`. Decision probes
exercise the production guard in both job orders and reject a stale snapshot
after sibling cancellation. Separate probes verify intermediate and final
T107 acknowledgements under the same rollback preference. Independent
PostgreSQL connections verify the exact
run, job and invocation slot after each operation. The probes exercise the
existing commit-only transaction configuration and keep deployment opt-in
separate. They add no dependencies and use the project's AGPL-3.0-or-later
licence.

## Verify the deployment gateway

The T77 release and finish RPCs and the T107 decision settlement RPC return a
void acknowledgement. The worker
accepts the PostgREST `204 No Content` response after verifying the gateway,
with an absent `Preference-Applied` header or one `tx=commit` value. A rollback
preference, ambiguous header or unexpected response fails the operation.
[PostgREST void RPC response](https://github.com/PostgREST/postgrest/blob/main/test/spec/Feature/Query/RpcSpec.hs)

Keep `AGENT_INVOCATION_COMMIT_ONLY_GATEWAY` unset until the serving path has
been checked. Set the effective PostgREST `db-tx-end` to `commit` on every
instance that can serve that origin. The environment setting is
`PGRST_DB_TX_END=commit`. Configure the gateway to forward RPC POSTs directly
without caching or replay. [PostgREST transaction settings](https://docs.postgrest.org/en/stable/references/configuration.html#db-tx-end)

Use an isolated deployment with the same gateway configuration, service-role
RPC path and database routing as production. Create synthetic interactive
runs under a live session and synthetic jobs under active leases. For each
serving path, test release and finish both with an ordinary request and with
`Prefer: tx=rollback`, using a fresh invocation for every case. Confirm the
grant in a separate request and record its exact identifiers before the void
call. Require the canonical successful response and use an independent database
connection to verify the committed result through the same database:

- Release removes the exact row from `opencharter_private.agent_run_invocations`.
  The run remains running and the job remains leased when present.
- Finish removes the exact row and sets the selected terminal status in
  `opencharter_private.agent_runs`. A job-backed success completes the exact
  job in `opencharter_private.agent_jobs`. A failed or cancelled finish fails
  that job. Use runs without unsettled sibling jobs for these probes.

Also exercise T107 with both outcomes through the service gateway. Create
synthetic decision jobs with a committed edit and a separately rejected
replacement. For `intermediate`, verify the exact slot was removed and the
current job completed while the sibling still needs the running run. For
`succeeded`, verify the exact slot was removed and the run and last job
succeeded. Check each outcome with and without the rollback preference.

The rollback preference must have no effect on those changes. Keep the
test session, service credential, tokens and response contents out of logs.
After checking all instances, set `AGENT_INVOCATION_COMMIT_ONLY_GATEWAY` to
the exact value of `NEXT_PUBLIC_SUPABASE_URL` and restart the worker. Clear
that setting and restart before changing routing or transaction settings, then
repeat the check before re-enabling the guard.

The adapter reuses `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
and `SUPABASE_SERVICE_ROLE_KEY`. Unit tests use synthetic data, a local HTTP
gateway fixture and a compiled test graph. The isolated database suite covers
the actual T77 concurrency and transaction rules. Node.js 24 and the existing
Zod dependency use the MIT licence. OpenCharter worker code is
AGPL-3.0-or-later. The guard adds no dependencies.
