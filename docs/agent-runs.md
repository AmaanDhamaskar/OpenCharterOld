# Agent run storage

The [migration](../supabase/migrations/20261201003900_agent_runs.sql) creates
`opencharter_private.agent_runs`. It stores a database-issued run UUID, company, workspace, kind,
creation time, state, exact usage, and the actor's membership snapshot. Prompts, inputs, outputs,
checkpoints, secrets, and error text belong outside the registry.

Every run has one workspace. Interactive runs can use any existing workspace to which the actor has
access. Record-integrity sweeps use Equity, and Compliance sweeps use Compliance. Scheduled runs
must be created on behalf of an actor with an exact company membership. The scheduler's authority
to select that actor and the permitted tools belong to later work.

## Tenant and grant binding

The company foreign key requires an existing company. The foreign key on company and membership
ID targets the permanent membership ID reservation. At insertion, a trigger checks the live
membership under a row lock. It matches the company, actor, membership ID and exact
`memberships.updated_at` timestamp, including its microseconds. The membership must cover the
chosen workspace. Admin memberships cover every existing workspace.

A grant edit, deletion or replacement leaves the saved actor, grant ID and version intact. The
stored snapshot is provenance. Each later operation must establish its own current authority. The
company and run ID form the primary key and support scoped lookups and downstream foreign keys.
The company and membership ID index supports the reservation foreign key and scoped grant history
lookups.

## State and usage

A new run defaults to `queued` and zero usage. The other supported states are `running`,
`succeeded`, `failed` and `cancelled`. Input and output tokens are separate whole-token counters,
each capped at 1,000,000,000. Cost is an integer count of millionths of a US dollar, capped at
1,000,000,000,000. These are storage bounds. Deployment budgets and pricing are enforced by later
code. Counters can only increase or stay the same. Updates preserve the creation time and all
identity fields. A run row is retained as history.

## Access and later integration

The table denies all four operations through row-level security and has no direct grants for
`anon`, `authenticated`, `service_role` or `PUBLIC`. The service role bypasses row-level security,
so keeping its table privileges revoked is essential. Migration 04000 exposes authenticated
creation and lookup for exact interactive tasks through the run authority RPCs.
[Interactive run authority](agent-run-authority.md)

Trusted routines must scope every operation by company and run ID, verify live account and grant
authority, and apply the fixed tool catalogue for the workspace, kind and task. Creation uses the
database defaults for the run ID, creation time, state and counters. State transitions
should atomically check the expected state and serialize updates on the run. Retry handling must
prevent usage deltas from being counted twice. Worker inputs must validate integer units before
SQL casts. Effectful actions still require a recorded human decision and fresh authority checks.

No configuration, providers or dependencies are added. The database test runner automatically
includes the [rollback-isolated suite](../supabase/tests/agent_runs.sql).
