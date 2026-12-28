# Private signing database session profile

[M4-T123](tasks/M4/M4-T123-signing-session-profile.md) adds an admission check to
the [T113 transaction runner](signing-transaction.md). It exercises the check with the
existing pinned JavaScript `pg` driver and a module-owned, single-use in-memory
transport. The guest-code path still has no live entry point.

## What the driver checks

The fixture supplies a backend PID in the PostgreSQL startup response. The driver
checks a fixed, parameter-free query on that same client both before
`BEGIN ISOLATION LEVEL READ COMMITTED` and after PostgreSQL confirms the transaction.
Both replies must report the same positive PID as startup. The query has no
request parameters and reads only PostgreSQL session and catalog state.

| Area | Required result |
| --- | --- |
| Identity | Expected database, exact `session_user` and `current_user`, and a login without superuser, BYPASSRLS, database creation, role creation or replication attributes. |
| Primary and transaction | No recovery, both read-only flags off, Read Committed, `row_security=on`, `search_path=pg_catalog, pg_temp`, UTF-8 and UTC. |
| Installed version and durability | Exact PostgreSQL `server_version_num` for the expected patch release, `fsync=on`, `full_page_writes=on`, `synchronous_commit=on`. The synthetic profile uses 17.12, matching the major and patch of the repository's [disposable race image](decisions/0064-postgres-race-image-identity.md). |
| Deadlines | `lock_timeout=500ms`, `statement_timeout=2s`, `idle_in_transaction_session_timeout=1s` and `transaction_timeout=5s`. The worker also retains the T113 monotonic limits. |
| T87 diagnostics | Both parameter log lengths zero, statement logging `none`, duration logging off, both statement duration thresholds `-1`, transaction sample rate zero, error verbosity `terse`, and both `log_min_messages` and `log_min_error_statement` at `panic`. Session-local preload libraries must be empty. |

Each probe requires one text column named `profile`, one row, the exact
`SELECT 1` command tag and the correct ReadyForQuery state. The column carries
a size-limited JSON array with one typed value per position. Missing,
inaccessible, malformed and extra values fail admission. A notice during
startup or a probe also fails admission. The transport closes after
failure. If BEGIN completed and the connection is still synchronized, the
runner first attempts its bounded rollback. The caller receives the
existing fixed outcome without a raw notice, error, result or input.
Neither private command can dispatch without admission and current
qualification evidence.

The probe relies on the PostgreSQL distinction between settings that
require a privileged role to **change** and settings restricted from
**reading**. The listed T87 settings are ordinarily readable in PostgreSQL
17. A server that refuses any required read fails the probe. Settings
such as `shared_preload_libraries` and `session_preload_libraries` have
privileged visibility and require separate operator evidence, including
the effective loaded extensions and hooks. The signing login needs no
`pg_read_all_settings` membership, generic settings reader or elevated
SQL routine. Inspect the exact installed build's definitions during
qualification. [PostgreSQL 17 GUC definitions](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/utils/misc/guc_tables.c) ·
[Visibility enforcement](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/utils/misc/guc.c) ·
[BackendKeyData and ReadyForQuery](https://www.postgresql.org/docs/17/protocol-message-formats.html)

## Evidence and limits of the probe

The synthetic runner requires explicit evidence for transport, access,
installed build and diagnostics. The evidence must match its expected
endpoint and port, database, login, effective role, workload, build and
configuration generation. For fixtures the evidence is valid for at most
60 seconds. It fails if missing, mismatched, premature or expired. The
runner bounds expiry by a monotonic deadline as well as checking wall
time. Synthetic claims exercise the admission contract and have no live
authority.

For a live adapter, the deployment owner must provide evidence from the
qualified direct connection and a protected provisioner-controlled record.
The trusted runtime must validate the record, select the active generation
and bind it to the exact target and workload before accepting private
data. The request and login do not supply their own evidence. A matching
PID or server version number alone cannot prove these external claims.

| Claim | Evidence source |
| --- | --- |
| Direct primary transport | On the actual socket, verify TLS with the configured CA and expected hostname. Independently verify the private network path and primary routing, including absence of a pooler, proxy termination or replica. |
| Effective access | Use the [T102 ACL inventory](signing-role-qualification.md) with the installed lane migrations. Verify effective login, PUBLIC and inherited grants, exact execute-only routines, owner privileges, forced RLS and protected context. |
| Exact build | Record trusted installed image or binary provenance and platform, including bundled and loaded extensions. Match the approved release and its observable server patch version. |
| Diagnostic sinks and restricted settings | Independently inspect effective privileged GUCs, startup options, role and database defaults, server collectors, extensions and query-plan or audit hooks, intermediary and client tracing, APM and crash handling. Run the [T87 negative controls](signing-sql-privacy.md#required-write-boundary) across every enabled sink while preserving the product audit. |

Close admission and drain sessions before changing the endpoint, failover
target, network or TLS identity, credentials or role grants, database or
extension build, profile configuration, command schema, logging or sinks.
Invalidate evidence on an unexpected change or expiry and requalify
before reopening admission. Time-limited evidence alone cannot detect
administrator changes between probes. Operators must control the
qualified generation through the transaction and keep each session
exclusive. If the deployment cannot enforce that boundary, its signing
lane stays disabled. [T88 physical transaction profile](signing-service.md#physical-transaction-profile) ·
[T109 deployment gates](signing-deployment.md)

## Isolated live qualification before activation

1. Start the approved disposable PostgreSQL build on an isolated network
   with test-only TLS and a dedicated synthetic login. Provision the
   intended access boundaries and evidence on that target. Verify actual
   startup, the pre-BEGIN and in-transaction queries, and that the
   least-privileged login can read the required settings without reading
   protected settings.
2. Independently vary the peer, endpoint, database, login, role, effective
   access, server build, recovery state, transaction settings, every
   diagnostic setting and the evidence generation. Include a transaction
   override, removed setting visibility, an intervening settings reload
   and a second physical backend. Check that no private Bind occurs on
   rejected paths.
3. Exercise the four server deadlines and the worker deadline with held
   locks, slow statements, idle transactions and cancellation. Interrupt
   startup, query replies and commit acknowledgments. Confirm rollback or
   abandonment before commit and exact receipt recovery after an
   uncertain commit. Verify limits on server projections, parser
   buffering and host memory under the expected concurrency and payload
   size.
4. Use disposable synthetic diagnostic markers in native pre-entry,
   routine, constraint and commit failures. Inspect each enabled sink
   inside the isolated harness and record only pass/fail evidence.
   Complete the remaining role, authorization, receipt and topology
   gates in [T88](signing-service.md#qualification-before-activation)
   for each deployment profile before enabling a lane.

This task adds no deployment configuration, dependency or licence
change. The existing driver remains a development dependency. The code,
tests and documentation use the repository's AGPL-3.0-or-later licence.
