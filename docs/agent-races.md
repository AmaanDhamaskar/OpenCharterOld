# Agent action concurrency tests

The hosted `verify` workflow runs the action races after the holder and run authority
races. To run the same check, install GNU `timeout`, make the existing pinned image
`public.ecr.aws/supabase/postgres:17.12.0.006` available on the local Docker daemon
and run `bash scripts/db/agent_run_authority_race.sh --actions` from the repository root.

The runner uses the Unix Docker socket and a fresh PostgreSQL container with no network
or published ports. It applies the repository migrations through 04500 and seeds fictional
users, grants, obligations and placeholder evidence. It takes no credentials or service
configuration and calls no model or provider.

Each lock race uses independent PostgreSQL sessions. A writer announces readiness after
taking its lock and an observer confirms that the worker is blocked by that specific writer
before releasing it. The expiry case backdates the synthetic approval and uses the database
clock to prove it was valid while the worker was blocked and expired before release.
[PostgreSQL 17 session and lock functions](https://www.postgresql.org/docs/17/functions-info.html)

- Two workers executing the exact approval get the same receipt. The obligation advances once
  with the reviewed evidence and approver attribution. One execution receipt, one execution
  audit and one completion event persist for that obligation.
- The worker sees the human completion once the competing transaction commits. The human's
  evidence and attribution persist with one completion event and no worker receipt.
- Before and after the administrator commits a rejection, the worker denies execution against
  that decision. A worker waiting through approval expiry or approver revocation also receives
  the specific denial. All three obligations remain open at their original revision.

PostgreSQL bounds statements and idle transactions. The runner bounds Docker commands,
suppresses SQL output in CI and removes the disposable container, volumes and temporary files
on exit. Each race verifies the resulting committed state. The suite adds no dependencies.
The existing Supabase Postgres repository uses the PostgreSQL License and the OpenCharter
test files use AGPL-3.0-or-later.
[Supabase Postgres licence](https://github.com/supabase/postgres/blob/develop/LICENSE)

[Worker RPC and retry behavior](agent-closure.md) · [Database boundary tests](../supabase/tests/agent_closure.sql)
