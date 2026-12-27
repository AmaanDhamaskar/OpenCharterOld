# Private PostgreSQL driver qualification

[M4-T101](tasks/M4/M4-T101-signing-pg-driver.md) exercises the JavaScript
client selected by [ADR 0059](decisions/0059-signing-service-authority.md)
with Node 24.23.0 and pnpm 12.25.1. The worker adds only development
dependencies. The client connects to a bounded in-memory duplex stream
that supplies fixed protocol replies. The test grants no role access and
has no database, credentials, DNS, TCP or TLS. Keep signing disabled
pending the database and deployment checks below.

## Release and dependency evidence

Both [pg 8.23.1](https://registry.npmjs.org/pg/8.23.1) and
[@types/pg 8.23.1](https://registry.npmjs.org/@types%2fpg/8.23.1) were the
public npm stable tags at qualification. The
[upstream pg tag](https://github.com/brianc/node-postgres/tree/pg%408.23.1)
matches ADR 0059. The runtime requires Node >= 16.0.0 and exposes a
JavaScript ESM wrapper and CommonJS entry with no bundled declarations.
The separate MIT declarations expose the Client, query/result and
transaction-status APIs used in the tests. The exact package pins satisfy
the workspace resolution and licence policy. No replacement is needed.

The branch-only [public resolver run](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52164265764)
used the pinned workspace toolchain and a lockfile-only install with
lifecycle scripts disabled. It checked registry metadata and tarball
SHA-512 against each dependency's frozen lock entry. Its workflow was
removed from the branch before review. The driver and declarations
have no install hooks or `binding.gyp`. The driver's only script is
its upstream test script. The optional `pg-native` peer is unresolved
and absent from the lockfile. The ESM `Client` export resolves to the
same class as the pure JavaScript implementation in the test.
[Runtime manifest](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg/package.json) ·
[Driver entry point](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg/lib/index.js)

| New lock entries | Licence |
| --- | --- |
| `pg@8.23.1`, `@types/pg@8.23.1` | MIT |
| `pg-connection-string@2.14.1`, `pg-pool@3.14.0`, `pg-protocol@1.16.1`, `pg-types@2.2.0`, `pgpass@1.0.5` | MIT |
| `pg-cloudflare@1.4.1` (optional Cloudflare stream path) | MIT |
| `postgres-array@2.0.0`, `postgres-bytea@1.0.1`, `postgres-date@1.0.7`, `postgres-interval@1.2.0`, `xtend@4.0.2` | MIT |
| `pg-int8@1.0.1`, `split2@4.2.0` | ISC |

The published packages and their tarball manifests agree on the declared
licences. The `pg-types` and `pgpass` tarballs declare MIT and carry
the licence text in their READMEs. The declaration tree reuses the existing MIT
`@types/node@24.19.4` and `undici-types@7.24.6` entries. Retain upstream
copyright and permission notices when distributing dependencies.
[pg-types licence](https://github.com/brianc/node-pg-types/blob/v2.2.0/README.md#license) ·
[pgpass licence](https://github.com/hoegaarden/pgpass/blob/v1.0.5/README.md#license)

## Effective connection and diagnostic defaults

- Construct an explicit server-only `Client` with one connection per
  transaction in the initial profile. With omitted fields the driver
  consults `PGHOST` and `PGPORT` (then `localhost` and 5432), `PGUSER` (then
  the OS user environment) and `PGDATABASE` (then the selected user).
  A host beginning with `/` selects a Unix socket. `PGAPPNAME`, `PGOPTIONS`
  and replication configuration can affect startup. Require explicit,
  validated endpoint and login fields and a fixed non-identifying
  application name. Exclude ambient overrides, pipeline mode, pool
  reuse and `NODE_PG_FORCE_NATIVE`. The latter selects the optional
  native implementation for any nonempty value.
- Supply a private credential from deployer configuration. A missing
  password falls through to `PGPASSWORD`. An unset password at a
  password challenge can trigger a `PGPASSFILE` or platform-default
  password file read, with upstream deprecation and file diagnostics.
  The Client also supports a synchronous or asynchronous password
  provider. Neither password property non-enumerability nor URL
  parse-error redaction makes whole-object logging safe. Use explicit
  fields and exclude arbitrary connection strings. Parsed connection
  strings override the supplied fields and can also replace TLS options
  and read certificate files.
- TLS defaults to off unless configured or selected by `PGSSLMODE`.
  The environment values `prefer`, `require`, `verify-ca` and
  `verify-full` all enable TLS in this release, and `no-verify`
  disables certificate rejection. URL parsing and its optional libpq
  compatibility mode have different semantics. Require explicit TLS
  with the deployment CA, `rejectUnauthorized: true`, standard Node
  peer verification and the verified primary DNS name. Pin the
  PostgreSQL SSLRequest negotiation path for initial qualification.
  Exclude ambient TLS overrides and insecure verification modes.
  SCRAM channel binding defaults to off and requires its own explicit
  deployment policy. Test credentials, TLS and authentication shape on
  the deployment's direct primary connection.
- The actual JavaScript Client's connection timer is zero unless
  `connectionTimeoutMillis` is supplied. The compatibility connection
  parameters also read `PGCONNECT_TIMEOUT` for the libpq string.
  Client TCP keepalive is opt-in. The client-side `query_timeout` has no
  default deadline and a client rejection does not prove a server
  cancellation or rollback. Statement, lock and idle-in-transaction
  limits have no driver-provided startup values by default. Configure
  finite deadlines and verify the effective server values, including the
  PostgreSQL 17 transaction timeout, before private binds.
- Install `error`, `notice` and `end` handlers before connection, with
  a fixed failure classification and no object rendering. Catch
  constructor, connect, query and teardown failures in the same privacy
  boundary. A notice is a separate event and can carry diagnostic fields.
  A connection can emit `error` while a query rejects or while idle.
  Do not subscribe to notifications or protocol message tracing on
  this client. Omit parameter, result and exception logging, query naming
  and compatibility paths that can emit warnings. Verify all server-side
  and process sinks under the [T87 profile](signing-sql-privacy.md#required-write-boundary).

[Versioned Client API](https://github.com/brianc/node-postgres/blob/pg%408.23.1/docs/pages/apis/client.mdx) ·
[Configuration defaults](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg/lib/defaults.js) ·
[Configuration precedence](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg/lib/connection-parameters.js) ·
[URL and TLS modes](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg-connection-string/index.js) ·
[Node TLS](https://nodejs.org/download/release/v24.23.0/docs/api/tls.html#tlsconnectoptions-callback)

## Wire behavior and buffering

The test exercises the real Client's `connect()`, `query()`,
`getTransactionStatus()` and `end()`. The fixture checks the startup
and frontend transcript byte for byte without printing it. A single
owned Buffer in `values` selects unnamed extended protocol via the
`query({ text, values })` API. The fixed SQL cast supplies the bytea
type with no explicit Parse OID list. The Bind parameter has format 1
and a byte length. The exact zero and non-UTF-8 bytes arrive unchanged.
The test also checks Describe, Execute and Sync and requests format 0
for results. Use only fixed SQL with typed placeholders and no
interpolation. Keep private data out of identifiers and query names.

Project one bounded canonical Base64 string as PostgreSQL `text` (OID 25)
with Base64 line breaks removed in the fixed SQL projection. Check exact
field and row shape, text format, canonical encoding, length and digest
before using a result. The fixture proves the decoder returns the exact
text and that it round-trips the synthetic bytes. The actual SQL
projection and line-break behavior still require a database test. Do
not substitute binary result mode or treat a TypeScript row generic as
validation. The pinned protocol parser reads DataRow fields as UTF-8
strings before type parsers run. Type conversion cannot recover bytes
lost in that step. Use the default text parser for this field and
avoid global parser overrides.

The driver serializes binds into a buffer, may copy or retain buffers
when assembling protocol messages, and accumulates query rows by
default. It does not enforce the service's frame or row limits and
does not stream a large field through these APIs. Enforce the
[ADR 0059 transfer limits](signing-service.md#artifact-transfer-and-verification)
before binding and in the authorized SQL projection. Retrieve one frame
at a time, with 33,554,476 ASCII bytes as the largest Base64 field and
bounded metadata separately. Account for JS strings, driver buffers,
decoded copies, retained serializer capacity and the verifier working
set. Validate the resource budgets on the real topology before use.

[PostgreSQL 17 extended protocol](https://www.postgresql.org/docs/17/protocol-flow.html#PROTOCOL-FLOW-EXT-QUERY) ·
[Bind serializer](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg-protocol/src/serializer.ts) ·
[DataRow parser](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg-protocol/src/parser.ts) ·
[Result parsing](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg/lib/result.js)

## Commit and failure outcomes

Use static `BEGIN ISOLATION LEVEL READ COMMITTED`, `COMMIT` and
`ROLLBACK` commands. Serialize all calls on the same checked client.
For a successful response the promise settles after ReadyForQuery and stays pending after CommandComplete alone. The test withholds ReadyForQuery to
check that ordering. Require a `COMMIT` command result of the expected
shape and idle (`I`) state, and apply the service's live authority and
receipt rules before release. `getTransactionStatus()` reports the last
ReadyForQuery status. The result's `command` is parsed from the wire
tag rather than a copy of the raw tag.

An explicit `ROLLBACK` command succeeds with a rollback result. A
`ROLLBACK` tag in response to `COMMIT` is a failed commit. An unexpected
status also fails closed. A notice cannot acknowledge a commit. A
disconnect before ReadyForQuery rejects even if the command tag was
seen. A server ErrorResponse can reject the query before ReadyForQuery;
a later idle state does not turn that failure into success. Treat
uncertain commits as unknown, close the suspect connection and recover
through the [exact authorized receipt](signing-service.md#code-verification-receipts)
on a fresh verified connection before any replay. Only fixed outcomes
and counters leave the fixture, including when a test fails.

[PostgreSQL 17 message formats](https://www.postgresql.org/docs/17/protocol-message-formats.html) ·
[Client handlers](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg/lib/client.js) ·
[Query handlers](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg/lib/query.js)

## Database and topology gates

- **TLS and topology.** Qualify the exact direct PostgreSQL 17 primary,
  DNS name, CA, authentication and network limits. Test good and wrong
  names, unexpected CA, expired certificates, TLS refusal, authentication
  failure and primary failover. Check that sockets cannot reach a pooler,
  replica or fallback endpoint and that all configured peers have the
  same direct physical-session profile.
- **Login and role.** Prove four distinct execute-only identities, effective
  grants through `PUBLIC`, private function and forced-RLS scope checks,
  denied direct relation reads and writes, and no caller-controlled
  search path or role changes. Verify same backend identity and the
  authority/profile checks from startup through commit. Confirm context
  cleanup and profile drift detection with a second transaction in an
  isolated test even though the initial service closes connections.
- **Transaction and recovery.** Test actual binary binds and canonical
  text projection with embedded zero bytes, non-UTF-8 and Base64 wrapping.
  Cover known rollback, failed-transaction commit tags, a deferred
  constraint failure, lock and statement deadlines, cancellation and
  disconnects before and after the real server commits. Observe durable
  receipts on a fresh connection using exact scope with absence, mismatch,
  stale authority and conflicting replay cases. Verify the durable audit,
  counters and result are atomic and no rejected path releases a result.
- **Resource caps.** Test one-byte overflow and exact metadata and frame
  limits, row count and projection guards, backend and Node memory
  peaks under concurrent lanes, connection and staging quotas, timeout
  teardown and abandoned-stage cleanup. Check the 384 MiB process
  ceiling at the intended deployment sizing.
- **Diagnostic privacy.** Qualify all enabled SQL and process sinks at
  startup, Parse, Bind, execution and commit. Use synthetic markers for
  pre-entry, native constraints, deferred failures, notices and
  cancellation without emitting the marker or diagnostics. Include
  database and gateway logs, crash handling, telemetry, response errors
  and driver warnings. Verify fixed outcomes and the separately committed
  signing audit. See [T87 verification](signing-sql-privacy.md#verification-and-activation-work)
  and the [T88 qualification plan](signing-service.md#qualification-before-activation).
