# Finding concurrency tests

The hosted `verify` workflow runs the finding races as a required step in the workspace job
alongside the existing database, browser and concurrency checks. To run the same suite locally,
install GNU `timeout`, prepare the pinned image on the local Docker daemon, and run these commands
from the repository root.

```sh
python3 .github/ci/prepare_race_image.py
bash scripts/db/agent_run_authority_race.sh --findings
```

The existing harness runs real migrations through 05240 using Supabase PostgreSQL `17.12.0.006`.
It uses the local Docker and container PostgreSQL sockets. The container has no network or published
ports. The fixtures use a fictional company with an admin, an authorized Compliance member and
manual deadlines. For the duplicate-report case the fixture creates two runs under the same
enrollment through the private creation routine and claims both jobs through the worker RPC.
This exercises overlapping reports independently of the scheduler's dispatch deduplication.

The tests observe the blocking process through PostgreSQL before releasing each writer. They check
the following outcomes in separate transactions after commit.

- Identical coordinates filed under two active leases yield a single active finding and one material
  version. Each attempt has its own independently verified receipt. An exact retry adds no receipt
  or audit row.
- In both commit orders an unchanged rerun preserves the human dismissal of version one. The same
  actor can retry with the same reason and receive the original receipt.
- Concurrent requests by the same actor for the same material version record one choice.
  An identical concurrent retry confirms that receipt. A competing reason fails.
  The actor loses access to the receipt when the grant is revoked.
- When the dismissal commits first, a material deadline change reopens the same finding at version
  two and retains the version-one dismissal audit. When the change commits first, the pending
  dismissal of version one fails. Both orders retain the original version and filing history.
- A report blocked during a deadline edit cannot backfill the obsolete revision. An old filing receipt
  cannot be verified with the obsolete revision or substituted for the current coordinates.
- An obligation closure hides the finding and denies waiting filing and dismissal operations.
  A worker waiting on a source rechecks lease expiry. A worker waiting on a paused enrollment and
  a reviewer waiting on approved grant revocation both lose authority before writing.

The fixture keeps the lease tokens inside the database. Diagnostics use fixed scenario names and
suppress command output that could include fixture contents. The inherited statement, idle transaction,
client and barrier deadlines bound waits. The hosted step has a four-minute limit. The harness removes
its disposable container, volumes and temporary files on exit.

The suite uses existing configuration and dependencies. OpenCharter test code is AGPL-3.0-or-later.
The Supabase PostgreSQL image repository uses the PostgreSQL License. GNU Coreutils uses
GPL-3.0-or-later.

[PostgreSQL 17 session and lock functions](https://www.postgresql.org/docs/17/functions-info.html) ·
[Supabase Postgres licence](https://github.com/supabase/postgres/blob/develop/LICENSE) ·
[GNU Coreutils licence](https://www.gnu.org/software/coreutils/) ·
[Filing contract](agent-findings.md) · [Dismissal contract](finding-access.md)
