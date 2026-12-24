# Sweep job authority

Migration 04660 binds every dispatched sweep run to the ID and version of its approved schedule.
The run carries the company, workspace, detector, actor and exact membership snapshot from
that enrollment. A schedule change cannot alter the run's binding. Historical runs with an
empty binding retain their history and cannot enqueue, lease or resume sweep work.

| Workspace | Detector | Job kind |
| --- | --- | --- |
| Equity | `record_integrity` | `record_integrity_sweep` |
| Compliance | `compliance_deadlines` | `compliance_sweep` |

## Trusted dispatch

Read a candidate's company, schedule ID and version without locking the schedule first. In
the same read committed transaction as the dispatch bookkeeping, call
`opencharter_private.create_sweep_run_and_job(company_id, schedule_id, expected_version)`.
The function verifies the exact active T71 enrollment under lock and returns the new
`run_id` and `job_id`. The run and job commit together. SQLSTATE `42501` means the
candidate's enrollment is unavailable. Reread any newer enrollment for a new dispatch.
T31 and T72 own candidate selection, timing and dispatch deduplication. The helper creates
one new run and job for each successful call.

Trusted database routines can use
`opencharter_private.lock_sweep_run_enrollment(company_id, run_id)` to check the stored
binding. Keep its locks for the protected operation and recheck after downstream lock waits.
The lock order is company, membership, account, schedule, run and job, followed by any
invocation or operation-specific locks. Claim and invocation keep the current tenant, run
and lease checks. Worker RPCs use the existing service credential. The two new functions
are private to trusted database code.

## Revocation and recovery

Pause, reschedule and re-enrollment invalidate the old schedule version even if the
original grant is still current. A revoked or changed grant and an ineligible account also
block work. A worker cannot acquire, verify, release or finish an invocation or settle the
job under an invalid enrollment. Polling prefers due work whose enrollment appears current
and verifies it under lock. When no runnable candidate appears, a poll can reconcile one
due invalid job as `cancelled` with `authority_revoked`, leaving its run history intact.
A concurrent authority change can invalidate a candidate between selection and claim.
Active sweep work can still recover an expired lease with a fresh token and the same binding.

No new settings or dependencies are required. SQL and tests use the repository's
AGPL-3.0-or-later licence. The isolated rollback suite runs through `pnpm test:db`.

[Enrollment and admin calls](sweep-enrollment.md) · [Queue operations](decisions/0021-agent-queue.md) ·
[Invocation fence](agent-invocations.md) · [Rollback tests](../supabase/tests/sweep_job_authority.sql)
