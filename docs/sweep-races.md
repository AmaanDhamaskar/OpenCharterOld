# Sweep concurrency tests

The hosted `verify` workflow runs the sweep races alongside the existing database and browser
checks. To run the same suite locally, install GNU `timeout`, prepare the pinned image on the
local Docker daemon, and invoke the harness from the repository root.

```sh
python3 .github/ci/prepare_race_image.py
bash scripts/db/agent_run_authority_race.sh --sweeps
```

The harness applies real migrations through 04750 to a disposable Supabase PostgreSQL
`17.12.0.006` container. It uses the Unix Docker socket and a PostgreSQL socket inside the
container, with no network or published ports. The fixtures use fictional companies, grants and
Compliance obligations. The schedule changes and revocation use the approved admin RPCs.
Obligation writes and claims use the authenticated and worker RPCs. Lease tokens stay inside
the fixture database. The runner takes no credentials and prints fixed scenario results.

The lease fixture checks effective schema, table and column privileges for `anon`,
`authenticated` and `service_role` before granting temporary access. It tests row-level
security separately for `anon` and `authenticated`. The mutation probes run before the
roles receive SELECT privileges. The test rolls back the temporary grants and marker row.

The suite checks the following committed outcomes.

- Competing source transactions preserve distinct obligation changes and coalesce repeated edits
  to the same obligation reference. A due tick yields while their outbox row is busy and still
  dispatches the other company's targeted run. The worker poll and target read stay tenant-scoped.
- Two overlapping ticks consume the same due cadence and pending events in one run and job. The
  run represents a full scope scan and the durable cursor advances to the next cadence boundary.
- First claim folds in changes that commit while the worker waits for the enrollment lock. A busy
  outbox stays pending when first claim proceeds. Changes during a lease survive retry and can
  produce one follow-up after settlement while the attempted run keeps its original targets.
- A tick waiting on a pause or approved grant revocation leaves the pending batch and due cursor
  intact. The old queued job cannot get a lease. A new enrollment can dispatch a new batch under
  its own version.

The barrier checks PostgreSQL's blocking process IDs before the writer commits. For the 250 ms
production tick lock timeout, the writer polls inside its own database session to avoid adding a
Docker round trip before release. The contending tick must finish within a 200 ms statement
deadline so a lock timeout cannot satisfy the test. The suite retains the harness's database and
client deadlines and has a four-minute hosted step. The container, volumes and temporary files
are removed on exit. The suite needs no production configuration or new dependencies.

The OpenCharter test files use AGPL-3.0-or-later. The existing Supabase PostgreSQL image
repository uses the PostgreSQL License. GNU Coreutils uses GPL-3.0-or-later.

[PostgreSQL 17 session and lock functions](https://www.postgresql.org/docs/17/functions-info.html) ·
[Supabase Postgres licence](https://github.com/supabase/postgres/blob/develop/LICENSE) ·
[GNU Coreutils licence](https://www.gnu.org/software/coreutils/) ·
[Schedule contract](sweep-schedules.md) · [Event contract](sweep-events.md)
