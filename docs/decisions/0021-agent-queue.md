# 0021 Tenant-scoped agent jobs

## Decision

Use a private PostgreSQL table with an explicit company key and a composite foreign key to the real agent run. An action continuation also binds the exact immutable decision to that run. Queue rows carry identifiers, state and timestamps. Keep credentials, sessions, prompts, evidence and action parameters in their existing boundaries.

PGMQ uses visibility timeouts and row locks for concurrent consumers. Its generated live and archive tables have a message and headers but no company key or generated tenant RLS coverage. Adding company data to the message would still require tenant-aware changes to storage, archive and consumer APIs. The private table follows the M1 extraction queue decision and uses the same row for deduplication, lease state and retained terminal history. This adds no extension or dependency. PostgreSQL and the evaluated PGMQ source use the PostgreSQL License. [PGMQ queue DDL](https://github.com/pgmq/pgmq/blob/51468f6ba2afeb4a4a9a67e9a532f37b590a0929/pgmq-extension/sql/pgmq.sql) · [PGMQ licence](https://github.com/pgmq/pgmq/blob/51468f6ba2afeb4a4a9a67e9a532f37b590a0929/LICENSE) · [M1 decision](0010-extraction-jobs.md)

## Entry points

- Signed-in callers can use `enqueue_interactive_agent_job(company, run)` for their own existing interactive run. Enqueue locks and rechecks the exact live session and grant. Interactive reads still require their original application authorization on each access.
- Trusted database code calls `opencharter_private.enqueue_agent_job(company, run, kind, decision_id)`. The allowed kinds are `interactive`, `action_resume`, `record_integrity_sweep` and `compliance_sweep`. Use a decision ID for `action_resume`. The same company, run, kind and decision resolve to the original job, including after terminal settlement while the run and grant remain eligible. T68 supplies the transactional decision producer. T31 supplies authorized sweep enrollment and production, including checks for pause and enrollment changes.
- The worker calls `claim_agent_job(company)` with its server-configured company. Restrict callers to the deployed worker's service role. Keep the returned opaque lease token private. The queue stores its SHA-256 digest. An empty response means that this poll acquired no lease. The worker can poll again after its normal poll interval.
- Trusted worker-facing database routines use `opencharter_private.lock_agent_job_lease(company, run, job, lease_token)` in the transaction performing protected work. The check locks the company, exact memberships, active accounts, run and job in that order. Recheck the fence after downstream lock waits at the final authorization point. T68 owns approval-specific validation and effect execution. The decision link includes rejected and edited decisions for continuation handling. Applying an effect still requires the exact approval and the existing execution receipt.
- The worker calls `finish_agent_job(company, run, job, lease_token, outcome)` with `complete`, `retry` or `fail`. Keep completion and protected database results in the same transaction when the result must be atomic with settlement. Settle the active interactive or sweep job before transitioning its run to a terminal state in that transaction. A succeeded interactive run can also carry an action continuation.

## Lease and recovery

A lease lasts 120 seconds. When two workers select the same job, the claim locks its run and rechecks the job before issuing a lease. Expiry lets the next poll recover a crashed attempt with a fresh token. Explicit retries use delays of 5, 10 and 20 seconds. The fourth failed or expired attempt is terminal. Permanent failure and revoked authority also produce durable terminal states. Polling closes due revoked work without issuing a lease. A lease that has expired, been replaced or lost its grant cannot be used to access or settle the job. All lease operations use read committed isolation.

The database has no new configuration keys. T38 owns poller configuration and must use the fixed company and lease bounds. T67 tests concurrency across database connections.
