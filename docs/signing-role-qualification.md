# Signing role and tenant bootstrap qualification

[M4-T88](signing-service.md#database-functions-and-physical-sessions) defines four private
execute-only signing lanes on the PostgreSQL 17 primary. The ordinary Supabase database suite
runs the effective ACL inventory and rolls it back. The separate network-free disposable
PostgreSQL runner executes and rolls back the full synthetic lane, including the checks under its
NOLOGIN principals.
[Qualification SQL](../supabase/tests/signing_role_qualification.sql)

## Effective privileges on the isolated database

The test inventories the current database ACL and actual access of a fresh role with no
memberships or explicit grants. It reports PUBLIC CONNECT and TEMP, effective database and
`public` schema CREATE, all creatable schemas, callable non-catalog routines, reachable
application relations and sequences, and effective EXECUTE on a function created by the
fixture provisioner. For reachability, the inventory requires schema USAGE and checks
effective table and column privileges, including table TRUNCATE and MAINTAIN, or sequence
USAGE, SELECT and UPDATE. It checks these rights without operating on the relations.
The routine inventory requires both schema USAGE and routine EXECUTE. The new-function probe
measures EXECUTE separately and checks that a targeted PUBLIC revocation removes it. The
results are booleans and counts. Compare database defaults with the effective privileges of
each production identity and record only the qualification outcome.

| Surface | Qualification decision |
| --- | --- |
| Database CONNECT and TEMP | PostgreSQL grants both to PUBLIC by default. A role-level revocation cannot subtract its PUBLIC grant. TEMP permits temporary tables independently of schema CREATE. Document every reachable database and the allowed connection paths. |
| Database and schema CREATE | Database CREATE also permits schema creation. Check it and CREATE on every existing schema as separate rights. PostgreSQL 17 fresh databases give schema `public` ownership to `pg_database_owner` and grant PUBLIC USAGE. Upgraded databases and local ACL changes can preserve or add PUBLIC CREATE. A PUBLIC or inherited grant must be removed at its source for the affected privilege to become unavailable. |
| Functions and procedures | PostgreSQL defaults to PUBLIC EXECUTE. Schema USAGE controls name resolution. Revoke PUBLIC EXECUTE in the creation transaction for each private command and helper. Existing routines need their own ACL review. Adjust global default privileges for the actual creator if supported and review each schema's additive overrides. A schema-local default revocation cannot subtract a global default grant. Changing defaults does not rewrite existing ACLs. |
| Membership and relation access | Check direct and transitive grants with `pg_auth_members` and `pg_has_role` for membership, inheritance and SET. Check the caller's effective database, schema, routine, table, column and sequence rights, including effective grants through PUBLIC. Inspect existing application and extension routines reachable through an allowed schema, including definer routines. Distinguish platform catalog access from application authority. |

[PostgreSQL privileges](https://www.postgresql.org/docs/17/ddl-priv.html) ·
[Schema privileges](https://www.postgresql.org/docs/17/ddl-schemas.html#DDL-SCHEMAS-PRIV) ·
[Default privileges](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html) ·
[Privilege inquiry functions](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-INFO-ACCESS-TABLE)

### Provisioning and runtime

The deployment provisioner owns the database ACL and default privilege review and establishes
the private schema, separate non-bypass table and function owners, exact command grants and
per-lane login binding. Keep application login roles separate from provisioning accounts. Keep
the private schema outside the gateway's exposed schemas and confirm effective rights for
`anon`, `authenticated`, `authenticator`, `service_role`, the general worker and Agent paths.
Audit the installed image, database, role memberships and effective catalog and schema ACLs.
This task installs no credentials, roles or grants in a persistent database.

Treat a deployment with required PUBLIC TEMP or other conflicting effective grants as
incompatible with T88's current wording. For a supported deployment where the provisioner
controls these grants, qualify a database profile in isolation with explicit replacement grants
for consumers that need the rights before removing the conflicting PUBLIC grant. Test Auth,
PostgREST, Storage and worker workflows against that profile before considering deployment.
Preserve their access contracts and leave shared projects with required PUBLIC rights outside
the signing profile. A managed project whose operator cannot verify or enforce the required
ACLs and diagnostics keeps the signing lane disabled.

The runtime login has no provisioning powers or role membership. It uses only the intended
fixed command over the qualified direct primary connection. Before the first private bind,
verify the physical backend, authenticated session and effective role, Read Committed
transaction, row security, writable primary, durability and deadline settings, and T87's
server and client diagnostic profile. Requalify the topology and grants after upgrades or
privilege changes. Binary binds and fixed command outcomes complement settings and sink
qualification from parse through confirmed commit.
[T87 startup and diagnostic gates](signing-sql-privacy.md#required-write-boundary) ·
[T88 physical session profile](signing-service.md#physical-transaction-profile)

## Protected context and shared lock

The call role can execute the synthetic command. A separate non-bypass definer owns the
command and a third principal owns the fixture relations. A private context definer reads
the protected, provisioned company binding for `session_user` and creates an operation scope
for the requested selector. The private record matches company, selector, operation, authenticated
login, backend PID and top-level transaction ID. Its own FORCE RLS policies use those session
attributes directly, so looking up the context from another relation's RLS does not recurse.

The bootstrap record permits a fixed shared-parent lookup. A separate non-bypass definer
resolves the exact tenant-qualified parent under `FOR SHARE`. PostgreSQL requires SELECT
on the referenced columns and UPDATE on at least one column of the locked table. The fixture
shows the lock fails before that column grant and succeeds after it. The lock owner's SELECT
and UPDATE USING policies expose the same scope, and UPDATE WITH CHECK rejects an actual
write. Only after the locked lookup succeeds does the executor activate the scope for the
synthetic effect. The fixed command and helpers pin `pg_catalog, pg_temp` and qualify every
fixture relation and helper. [PostgreSQL row locking](https://www.postgresql.org/docs/17/sql-select.html#SQL-FOR-UPDATE-SHARE) ·
[PostgreSQL RLS policy commands](https://www.postgresql.org/docs/17/sql-createpolicy.html)

The test checks four policy operations on each test relation, including owner enforcement
under FORCE RLS and direct call-role denial. An independent catalog check rejects any effective
table or column privilege on the fixture relations even when RLS would deny the same operation.
The call role has USAGE on the fixture schema and can execute only `accept(bytea)`, with
no grant option. The same selector in another company cannot affect that company's row.
A foreign-only selector, absent scope, wrong caller, wrong backend or transaction context,
forged claims, role assumption and direct cleanup all deny. The command clears its exact
scope on success. A native CHECK failure after a synthetic write rolls back
both the write and context inside its handler. The harness reports only fixed outcomes and
checks fixture roles, schema and local settings after its independent rollback.

Changing the effective role for a test leaves the authenticated `session_user` intact. The
fixture uses PostgreSQL's superuser-authenticated `SET LOCAL SESSION AUTHORIZATION` capability
to emulate NOLOGIN identities. Ordinary Supabase demotes its `postgres` role. This connection
can inventory effective ACLs but PostgreSQL rejects an attempt to change its authenticated
session identity. The suite reports the limitation and rolls back the inventory fixture using
the installed privileges.
[Supabase PostgreSQL initialization](https://github.com/supabase/postgres/blob/3ab4bcf9774e6c7378e79bab369e3326e1862a01/migrations/db/migrations/10000000000000_demote-postgres.sql) ·
[PostgreSQL session authorization](https://www.postgresql.org/docs/17/sql-set-session-authorization.html)

The required CI proof runs the same SQL on the pinned PostgreSQL image with the race harness's
network-free, disposable `initdb` cluster. Its local initialization principal can emulate the
synthetic NOLOGIN identities. The harness requires the fixture's completed proof and
independent rollback notice. The ordinary Supabase inventory remains the evidence for that
stack's ACLs. A runtime sign-in and cross-transaction reuse on a physical connection require
their own qualification.
[Image provenance](decisions/0064-postgres-race-image-identity.md) ·
[CI check](../.github/workflows/verify.yml)

## Before production migrations

Make the effective-ACL profile an explicit provisioning prerequisite in T88. Inventory
available rights for every actual login and owner and compare with the deployment allowlist.
Qualify the required shared-parent UPDATE column grants against existing Record and Auth RLS
and triggers. Retain a protected, separately scoped bootstrap stage and qualify each real
operation's verified context, exact helper grants and lock ordering. For paired guest commands,
exercise the deferred guard against an early commit, verify cleanup on the same physical
backend across transactions, and test abandoned connections and exact receipt recovery. This
suite qualifies a fixed synthetic command and its independent rollback. Network identity,
driver and logging sinks, concurrent lifecycle races and the four real signing lanes require
their deployment qualifications before activation.
[T88 activation checklist](signing-service.md#qualification-before-activation)

The test and documentation use the repository's AGPL-3.0-or-later licence. They add no
dependencies or deployment configuration.
