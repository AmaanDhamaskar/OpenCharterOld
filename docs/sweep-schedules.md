# Sweep schedules

An active admin enrolls Equity record-integrity and Compliance deadline sweeps through
the [schedule controls](sweep-enrollment.md). Each enabled enrollment version is first
due one cadence after its change time. Cadences are elapsed minutes measured on UTC
instants. Pause and grant or account changes can make an enrollment ineligible. The
operator's session can expire while the exact enrollment remains valid.

## Dispatch and recovery

Migration 04700 registers the `opencharter-sweep-tick` pg_cron job to run once per minute.
Each execution samples PostgreSQL time and considers up to 32 eligible due enrollments,
oldest first. The tick verifies the current version and administrator under the T71
locks before dispatch. It then uses the [T83 private producer](sweep-job-authority.md)
to create the scoped run and T30 job in the same transaction as its cursor update.
Company, workspace, detector and grant come from the exact enrolled version.

Missed cadence slots coalesce into one run when the enrollment is next selected. The
next due time is the first cadence boundary after the tick, measured from that version's
change time. A repeated tick rechecks the durable cursor under the enrollment lock. A
new version uses its own cadence. Older runs retain their original binding and T83
enforces it at claim and execution.

Otherwise eligible rows beyond the batch limit remain due. A failed enqueue rolls back
its partial work, backs off that enrollment for five minutes and records a generic
warning with SQLSTATE. The next tick can proceed with other enrollments. Short lock
waits let a busy enrollment yield its attempt for a later tick. Transaction rollback
makes its uncommitted dispatches eligible for retry. The cursor holds only company,
schedule, version and next attempt time. RLS and table privileges restrict it to trusted
database code.

## Activation and operation

The migration can run with pg_cron unavailable. It attempts installation and registration
when the extension is available and its background worker is configured for the application
database. With no active cron job, enrollments and any existing worker leases still use their
database checks. Scheduled dispatch resumes on activation and coalesces missed cadences.

For managed Supabase, enable the pg_cron extension in the database if required. For
self-hosted PostgreSQL, install a compatible pg_cron package, configure
`shared_preload_libraries` and `cron.database_name`, and restart PostgreSQL if needed.
The worker must be able to connect as the migration role or use PostgreSQL background
workers as described in the upstream setup guide. Keep cron schema and job access
restricted to trusted database roles. [Supabase Cron](https://supabase.com/docs/guides/cron/install) ·
[pg_cron setup](https://github.com/citusdata/pg_cron/tree/v1.6.7#setting-up-pg_cron)

After enabling pg_cron, run the idempotent registration call in the application database
as the same trusted role that owns the migration functions. It returns false if registration
is unavailable. The job uses that role's privileges. If an operator previously disabled the
job, re-enable it through the Supabase Cron controls or the supported `cron.alter_job` API.

```sql
select opencharter_private.register_sweep_tick();
```

Check the named job and its execution status in Supabase Cron or `cron.job` and
`cron.job_run_details`. While automatic scheduling is unavailable, the same trusted database
role can invoke one bounded tick directly in a read committed transaction.

```sql
select opencharter_private.dispatch_due_sweeps();
```

## Event producer contract

T72 can call `opencharter_private.create_sweep_run_and_job(company_id, schedule_id, expected_version)`
in the same read committed transaction as its scoped target bookkeeping. Use the T71 lock order
for any reads or writes that must serialize with a tick. The producer checks the supplied exact
enrollment before creating the scoped run and job. Event deduplication, coalescing and target
storage belong to T72. The periodic cursor tracks scheduled dispatch only.

SQL and tests use the repository's AGPL-3.0-or-later licence. pg_cron is a PostgreSQL-licensed
database extension. The workspace adds no package dependency. The isolated `pnpm test:db`
suite uses rollback fixtures and checks registration when pg_cron is active. [pg_cron licence](https://github.com/citusdata/pg_cron/blob/v1.6.7/LICENSE) ·
[Rollback tests](../supabase/tests/sweep_schedules.sql)
