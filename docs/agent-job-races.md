# Agent job concurrency tests

The hosted `verify` workflow runs the job races alongside the holder, run authority and action
races. To run the same check locally, install GNU `timeout`, make the pinned image
`public.ecr.aws/supabase/postgres:17.12.0.006` available on the local Docker daemon, and run
`bash scripts/db/agent_run_authority_race.sh --jobs` from the repository root.

The runner uses the local Unix Docker socket and starts a disposable PostgreSQL container
without network access or published ports. It applies real migrations through 04600 and
creates fictional companies, membership grants and runs. The fixtures bind rows to a company and
use row-level security. Among application roles, only the worker can read the fixture lease tokens.
The runner takes no database credentials or service configuration and prints
only scenario results and fixed error messages.

Independent PostgreSQL sessions hold transactions open until an observer confirms that
the contender is waiting on the intended writer. The suite checks the resulting committed
state.

- Two authorized enqueues of one run return the same job. Two workers poll that job
  concurrently and only one acquires the current lease. While those sessions contend,
  an enqueue and a poll for the other company cannot reach the home job.
- The first worker exits without settling. The fixture backdates its lease expiration
  and two workers compete for recovery. One receives a fresh token for attempt two on
  the same job. The old token and the current token used with the wrong company both
  fail to settle it.
- Two workers try to settle the current lease. One completes the job and the second
  receives a lease denial. The original completion timestamp and job ID persist, and
  another enqueue and poll leave the terminal job intact.
- An approved membership revocation commits while a worker is waiting to settle.
  The worker is denied. The next poll after fixture expiry cancels the job, clears
  the fence and records the loss of authority.

PostgreSQL limits statements and idle transactions. The harness limits Docker commands
and barrier waits, and removes its disposable container, volumes and temporary files on
exit. The hosted step has a four-minute timeout.

The runner reuses the existing Docker image and GNU `timeout` prerequisite. The image
repository uses the PostgreSQL License, GNU Coreutils uses GPL-3.0-or-later, and the
OpenCharter test files use AGPL-3.0-or-later.
[Supabase Postgres licence](https://github.com/supabase/postgres/blob/develop/LICENSE) ·
[GNU Coreutils licence](https://www.gnu.org/software/coreutils/) ·
[Agent queue decision](decisions/0021-agent-queue.md)
