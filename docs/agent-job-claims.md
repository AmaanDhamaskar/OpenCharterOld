# Verify an agent job claim

Migration 05170 adds the service-role RPC `verify_agent_job_claim`. It confirms every field
of the T30 claim against the current lease under the T77 authority locks. Call it in a
separate read-committed request after `claim_agent_job` commits and before acquiring a run
invocation.

## Worker RPC arguments

Pass the claim fields from `claim_agent_job` directly to `verify_agent_job_claim`.

| Argument | PostgreSQL type | Claim field |
| --- | --- | --- |
| `p_company_id` | `uuid` | `company_id` |
| `p_run_id` | `uuid` | `run_id` |
| `p_job_id` | `uuid` | `job_id` |
| `p_lease_token` | `uuid` | `lease_token` |
| `p_kind` | `text` | `kind` |
| `p_decision_id` | `uuid` | `decision_id`, explicitly null for either sweep kind |
| `p_attempt` | `integer` | `attempt` |
| `p_lease_expires_at` | `timestamptz` | `lease_expires_at`, original timestamp string |

Preserve the timestamp's explicit offset and fractional seconds. PostgreSQL compares the
instant at microsecond precision. Keep the lease token in worker memory.

The only success receipt is the JSON boolean `true`. Inexact, expired, superseded or
unauthorized claims fail with SQLSTATE `P0002`, including when the run is ineligible for a T77
invocation. A null job ID or token fails with `22023`. Nonworker roles receive `42501`.
The transaction checks expiry against the database clock after acquiring the authority locks.
Verification leaves the job and run state intact.

## Dispatch and settlement

T38 polls for its configured company and passes the original claim to T58. T58 validates the
claim shape, confirms it through this RPC and requires a successful `true` response before
acquiring a T77 invocation or handing work to callbacks. Keep the verified claim fields
together for subsequent calls.

T77 acquisition and timed verification establish the invocation and its deadline in separate
requests. Continue to check invocation ownership at sensitive boundaries and use the T68
decision and approval path for action effects. Settle through the fenced job and invocation
APIs for the outcome, including atomic intermediate decision settlement where applicable.

The RPC uses the worker's existing Supabase service configuration and PostgreSQL functions.
The migration, tests and documentation use the repository's AGPL-3.0-or-later licence.
Run `pnpm test:db` against isolated local Supabase to exercise the rollback fixtures.

[T30 queue](decisions/0021-agent-queue.md) · [T77 invocations](agent-invocations.md) ·
[T68 decision jobs](agent-decision-jobs.md) · [Decision settlement](decision-lineage.md#settle-the-current-job) ·
[Migration](../supabase/migrations/20261201005170_verify_agent_job_claim.sql) ·
[Rollback tests](../supabase/tests/agent_job_claims.sql)
