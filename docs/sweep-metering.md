# Sweep explanation metering

Migration 05000 applies the [T10 budget](agent-budget.md) to optional explanations from
scheduled or event-triggered Equity Record integrity and Compliance deadline sweeps. The
database charges the exact run and the same company UTC-month balance used by interactive
calls. The first successful reservation pins the run's three limits and the company ceiling
for that month across both paths.

## Worker authority

The service-role RPCs use the committed job claim and the verified [T78 invocation](agent-invocation-guard.md).
Pass the exact company, run, job and lease token as `p_company_id`, `p_run_id`, `p_job_id` and
`p_lease_token`. Pass the active invocation ID and its private fence as `p_invocation_id`
and `p_fence`. These calls must run in read committed transactions. The database derives
the workspace, detector, actor and grant from the existing
[enrollment binding](sweep-job-authority.md). Interactive and decision jobs are ineligible.

The company row serializes both budget paths. The sweep path then locks the current grant,
eligible account, enrollment, run and job in the existing authority order. At the end of the RPC, after accounting,
the database checks the earlier of lease and invocation expiry. If that deadline has
passed, the RPC fails and rolls back any balance, receipt and run-counter changes.

## Reservation and settlement

| RPC | Additional arguments |
| --- | --- |
| `reserve_sweep_model_call` | `p_call_id`, `p_input_tokens`, `p_output_tokens`, `p_cost_usd_micros`, `p_input_token_limit`, `p_output_token_limit`, `p_run_cost_limit_usd_micros`, `p_monthly_ceiling_usd_micros` |
| `settle_sweep_model_call` | `p_call_id`, `p_outcome`, `p_reported_input_tokens`, `p_reported_output_tokens`, `p_reported_cost_usd_micros` |

1. Use a stable worker-owned call UUID for the same planned attempt. Send whole token
   counts and whole USD micros from the [existing model settings](agent-model-settings.md).
   Verify that the transaction committed the initial matching receipt with `created = true`
   and `state = 'reserved'`. Recheck current ownership before any provider I/O.
2. Repeat the exact reservation arguments after an ambiguous response. A replay returns
   the original UTC month and reservation time, its current state and `created = false`.
   A later qualifying owner can recover that receipt under a fresh lease and invocation.
   The replay gives no permission to dispatch.
3. Reconcile the first outcome under the same verified invocation that made the reservation.
   Submit `reported` with complete verified usage to release unused allowance.
   Use `uncertain` with null usage when it is unavailable. An `invalid` outcome or a verified
   overrun retains the full reserve and halts new reservations for the run and the original
   company month. Earlier calls can still settle under their live authority. A matching retry
   of a committed settlement returns its original time and charge.
4. If the original owner crashes or loses its lease or invocation before settlement commits,
   the full maximum stays accounted. A later owner can read an existing reservation or replay
   an exact completed settlement. An outstanding call cannot be refunded after ownership loss.
   Recovery uses the deterministic fallback when the explanation is unavailable.

A reservation always reconciles against its original UTC month. An overrun reported after
rollover can halt that prior month while other runs continue in the new month.

Migration 05000 stores the reserving invocation ID on the existing private call record.
Existing RLS and table privileges still apply. Keep lease tokens, fences, user sessions,
prompts and provider payloads outside billing storage. The migration adds no environment
variables or dependencies. The SQL, documentation and test fixtures use the repository's
AGPL-3.0-or-later licence.

## Contention checks

The hosted verification job runs `bash scripts/db/agent_run_authority_race.sh --sweep-metering`
against the pinned PostgreSQL image, with synthetic data and migrations through 05000.
Separate sessions compete for the last allowance with each caller taking the lead in turn.
The suite checks the committed receipts and exact company and run counters, repeats the
race with the first reservation rolled back, and lets a sweep invocation expire while
accounting waits on the monthly balance. The check uses the existing isolated harness and
requires no additional configuration or dependencies.

[Worker metering](agent-metering.md) · [Bounded sweep graphs](sweep-graphs.md) ·
[Database tests](../supabase/tests/sweep_metering.sql)
