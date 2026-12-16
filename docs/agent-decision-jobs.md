# Agent decision jobs

Migration 04650 queues one `action_resume` job in the existing private queue for each recorded
approval, rejection or edit. The decision, job and decision audit commit together. The migration
also queues existing decisions. The job keeps the company, originating run and immutable decision
IDs alongside its normal T30 lease state. The worker can claim it even if the browser missed the
decision response or the administrator's session ended. Current membership versions and account
eligibility still apply on claim and use. [Human decisions](agent-decisions.md) · [Job queue](decisions/0021-agent-queue.md)

An edit's job refers to the decision on the original action and carries the replacement ID only in
the resolved decision. The replacement stays pending until its own decision commits and creates
its own job. A pending action that expires without a decision has no continuation job.

## Worker calls

1. Call `claim_agent_job(company)` for the configured tenant. Use the company, run, job and lease
   token returned by T30. Keep the token private.
2. Call `resolve_agent_action_job(company, run, job, lease_token)`. Check the returned
   `company_id`, `run_id`, `job_id`, `action_id` and `decision_id` against the claim and
   the exact action being resumed. The response also supplies `review_id`, `decided_by`,
   `status`, `replacement_action_id` and `execution_id`. It carries no proposal parameters
   or document data.
3. For an approved action, call
   `execute_agent_action_job(company, run, job, lease_token, action, decision)` using the
   resolved immutable IDs. The database locks authority and the lease in T30 order, delegates to
   T15 and checks the lease again after T15's downstream locks and writes. Lease loss raises an
   error and rolls back the effect, execution receipt, history and audit together. Direct service
   access to `execute_obligation_closure` is revoked. [Closure and receipt](agent-closure.md)
4. Verify the durable receipt with a fresh resolution under an active lease. If delivery is
   ambiguous, retry with the same binding once the worker holds a valid lease. The same execution
   call in `executed` state returns the original T15 receipt. After the protected result is
   durable, settle the lease with T30's `finish_agent_job`.

| Resolution status | Meaning |
| --- | --- |
| `approved` | Exact approval is recorded and within its time window. T15 still checks the current obligation and evidence at execution. |
| `rejected` | The exact action was rejected. Record the terminal decision. |
| `edited` | The original action ended with an edit. The linked replacement has its own review and decision. |
| `expired` | The recorded approval's window elapsed before execution. Record the terminal outcome. |
| `executed` | The decision has a committed execution ID. The receipt remains available under a valid lease after approval expiry. |

A stale or foreign lease, wrong run, changed grant, or substituted action or decision yields an
unavailable error. A worker that loses its lease must stop and follow T30 recovery. The same job can
be reclaimed with a new token when T30 allows a retry. T15 can also reject a validly leased approval
if its obligation or evidence changed.

## Integration boundaries

- T26 uses the fenced execution call and verifies the tenant-bound receipt before releasing an
  effect result.
- T29 resumes the exact interrupted action using the resolved decision and records its terminal
  state. An edited action and its replacement have separate action and decision IDs.
- T55 can reuse the decision resolver in the transaction that protects leased history, keeping the
  acquired locks and rechecking the lease after any downstream waits. User history reads retain
  their existing session checks.

Use the existing worker service credential and read committed transactions. The migration adds no
configuration keys, dependencies or licence changes. The repository is licensed AGPL-3.0-or-later.
[Rollback tests](../supabase/tests/agent_decision_jobs.sql)
