# Sweep enrollment

Sweeps start disabled for every company. An active admin can enroll one supported detector in
its workspace using the same live Supabase Auth session and exact company membership required
for interactive runs. Each pair has an independent schedule.

| Workspace | Task | Future job kind |
| --- | --- | --- |
| `equity` | `record_integrity` | `record_integrity_sweep` |
| `compliance` | `compliance_deadlines` | `compliance_sweep` |

## Operator calls

Call `read_sweep_schedule` over the Data API with the verified user's access token. Provide
`p_company_id`, `p_actor_id`, `p_membership_id`, `p_membership_updated_at`,
`p_workspace_scope` and `p_task`. Keep all six fractional digits of the grant timestamp.
The response includes the schedule ID, configured enabled state, cadence in minutes, version
and last change time. An unenrolled pair returns `enabled=false` and `version=0`, with null ID,
cadence and change time.

Call `change_sweep_schedule` with the same bindings, the version returned by the read as
`p_expected_version` and `p_approved=true` after the admin confirms the exact operation.
Use the following operation and cadence inputs.

| `p_operation` | `p_cadence_minutes` | Result |
| --- | --- | --- |
| `enroll` | Integer from 1 to 10080 | Enable the pair and bind it to the approving admin's exact current grant. |
| `pause` | Null | Disable an existing schedule and retain its cadence and enrollment grant. |
| `reschedule` | Integer from 1 to 10080 | Change the cadence of an existing schedule and retain its enabled state and enrollment grant. |

Every accepted change advances the version, including enrollment of a previously paused pair.
Concurrent changes using the same expected version can have only one winner. After a stale
version or a lost response, reread the pair and get explicit approval for any further change.
Each committed change records the operator, exact operator grant and prior and current schedule
in the audit log. No session identifier or credential is persisted.

A changed or revoked membership invalidates its enrollment even if the configured enabled state
remains true. A suspended account is ineligible while its ban is in effect. An eligible admin
can pause an existing pair or explicitly enroll it under a current grant. Session expiry or
sign-out ends access to the operator calls. Background enrollment uses the recorded grant and
current account eligibility independently of the operator session.

## Trusted database consumers

T31 can select bounded candidates from `opencharter_private.sweep_schedules` in its trusted
scheduler. To authorize dispatch, call `opencharter_private.lock_sweep_enrollment` with the
candidate's company, schedule ID, version, actor, membership ID and version, workspace and
task. Continue only when it returns true. Bind the whole tuple to the scheduled run or job in
trusted storage. T72 uses the same contract for an eligible record change.

For leased work, match that stored tuple to the exact job and run, then use the same validator
alongside the current lease and operation-specific source checks. Keep authorization and the
protected operation in one read committed transaction. Acquire locks in company, membership,
account, schedule, run and job order. Select candidates without locking the schedule ahead of
its grant. The validator takes the schedule lock after verifying the grant and account and
checks account eligibility at the end. Recheck the enrollment and lease after downstream
lock waits, immediately before protected work. Every accepted change invalidates earlier
schedule versions. Fetch a fresh enrollment only for a new dispatch.

Migration 04655 adds no scheduler or event hooks and requires no deployment configuration or
dependencies. The SQL uses the repository's AGPL-3.0-or-later licence.
[Agent grant catalogue](agent-grants.md) · [Queue contract](decisions/0021-agent-queue.md) ·
[Rollback tests](../supabase/tests/sweep_enrollment.sql)
