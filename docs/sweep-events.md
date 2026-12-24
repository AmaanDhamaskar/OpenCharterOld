# Sweep events

Migration 04750 adds event dispatch to the existing minute tick. The admin's
approved Equity or Compliance schedule governs both cadence and event work.

| Source change | Sweep | Reference |
| --- | --- | --- |
| Approved native or imported ledger posting | Equity record integrity | Posting UUID |
| Nonprivileged vault evidence gets a new head in Equity or Compliance | The same workspace's sweep | Document UUID |
| Confirmed or corrected term on current eligible Equity evidence | Equity record integrity | Document UUID |
| Obligation creation, material edit or completion | Compliance deadlines | Obligation UUID |

Evidence eligibility uses the vault's PDF, DOCX and PPTX allowlist and the
current head in the same company and workspace. A supported head replaced by
an unsupported or sealed format requests a scope scan without carrying the
excluded document reference in the event. Scope and privilege are immutable
under the vault schema. The vault currently has no separate seal bit. Add an
authoritative seal check to event admission and live target selection if the
vault introduces a seal state for supported formats.

## Dispatch and retries

The source and its private outbox write commit together. Producers read the
enrollment as a snapshot and lock only the outbox. The tick revalidates the
company, admin grant, account and exact enabled version in T71 order before
dispatch. Pause, reschedule and re-enrollment invalidate old batches. A later
eligible change replaces an obsolete batch in the same outbox slot. A revoked
grant can neither add new events nor dispatch its saved batch.

Each schedule can have one pending batch. It keeps at most 16 distinct typed
UUID references. Overflow requests one full scope scan and drops the target
list. The tick considers at most 32 eligible schedules at a time, using the
existing periodic cursor and any pending event time. Event-only dispatch
preserves the cadence. When work is due for both reasons, one full scope scan
satisfies both. The tick uses T83's private producer so the exact enrollment,
run and job commit along with dispatch bookkeeping. Enqueue errors retain the
pending change and back off for five minutes. Contended outbox rows yield to
the source writer and remain available for a later tick.

An unclaimed job can absorb more targets or widen to a scope scan. Its first
claim also folds in committed events available at that point. Once a job has
been attempted, changes stay in the outbox until the job settles, including
while it waits for a retry. One follow-up can cover both the backlog and any
cadence due at that point.

## Consuming event references

A targeted run's private batch retains its opaque references for the run's
history. A run without a target batch represents a full scope scan.
`opencharter_private.read_sweep_event_targets(company_id, run_id)` checks
the exact current enrollment and filters each reference against live source
metadata. A null result denotes a scope scan. An empty array denotes a
targeted batch with no currently eligible references. The downstream worker
adapter must validate its lease and recheck source authority when reading
facts. An event reference grants no access to the underlying record. 
Use the existing cron configuration and activation procedures. There are no
new settings or dependencies. The migration and tests use AGPL-3.0-or-later.
The rollback tests use synthetic fixtures through `pnpm test:db`.

[Schedule operations](sweep-schedules.md) · [Enrollment](sweep-enrollment.md) ·
[Job authority](sweep-job-authority.md) · [Rollback tests](../supabase/tests/sweep_events.sql)
