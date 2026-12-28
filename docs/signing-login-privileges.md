# Signing login privilege gate

The private deployment installer runs this PostgreSQL 17 check on the selected primary for the
member, guest, effect, issuer and certificate-control lanes. It verifies each login against a
deployment-controlled manifest and returns one fixed pass or failure message. The checker reads
catalogs in one repeatable-read, read-only transaction. It supplies no role credentials, changes
no grants and invokes no command functions.
[T88 authority design](signing-service.md#database-functions-and-physical-sessions) ·
[T109 deployment profile](signing-deployment.md)

## Installer input

Keep the manifest in installer custody and review it with the exact deployment revision. Use
libpq connection configuration for the installer session and supply the manifest file to
[the checker](../scripts/db/signing/check_login_acl.sh).

~~~bash
bash scripts/db/signing/check_login_acl.sh /private/install/signing-login-acl.json
~~~

The installer session needs read access to the relevant catalogs. Use the deployment's approved
direct primary connection and the configured TLS verification for that connection. The manifest
must name the current database exactly. Its five keys identify separate, existing LOGIN roles
with NOINHERIT. Each lane names its one private schema. Lanes may share the schema while the
login identities and command signatures stay distinct. This is a synthetic example for an
installation checkpoint before any commands are installed.

~~~json
{
  "database": "synthetic_signing",
  "lanes": {
    "member": {"login": "synthetic_member", "schema": "synthetic_commands", "commands": []},
    "guest": {"login": "synthetic_guest", "schema": "synthetic_commands", "commands": []},
    "effect": {"login": "synthetic_effect", "schema": "synthetic_commands", "commands": []},
    "issuer": {"login": "synthetic_issuer", "schema": "synthetic_commands", "commands": []},
    "control": {"login": "synthetic_control", "schema": "synthetic_commands", "commands": []}
  }
}
~~~

After installing a lane's approved commands, enumerate them as objects such as the following.

~~~json
{"name": "accept", "argumentTypes": ["pg_catalog.bytea"]}
~~~

Use the exact catalog names for the login, schema and function. In `argumentTypes`, use each
input type's schema and PostgreSQL catalog type name in declaration order, quoted as SQL
identifiers where required. For example, an integer is `pg_catalog.int4` and an integer array is
`pg_catalog._int4`. The catalog lookup matches the entire ordered argument list and requires a
function without variadic or default arguments. Duplicate JSON keys, lanes sharing a login or
signature, missing objects and unexpected fields fail the gate. An empty `commands` array
requires zero application routine EXECUTE privileges in the database. Preserve the signed-off
input independently of the installed ACLs so an unexpected grant cannot redefine the allowed set.

## Effective privilege policy

- Require CONNECT to the selected database, private schema USAGE and EXECUTE on the lane's exact
  commands. PUBLIC may supply target CONNECT. Require PUBLIC denial on the private schema and
  allowed functions. Give the logins no role membership in either direction, elevated role flags,
  owned objects or grant options. Catalog ownership dependencies are checked across the cluster.
- Disallow effective database CREATE, TEMP and CONNECT grant options across the cluster. Disallow
  CONNECT to any other database that accepts connections. Check effective CREATE on every schema
  and deny USAGE outside the private schema and `pg_catalog`. This includes `public`,
  `information_schema`, other application schemas and private schema exposure inherited
  from PUBLIC. Schema USAGE alone gives no command authority.
- Apply the same allowlist to routine, relation, sequence and column ACLs across all schemas,
  regardless of schema USAGE. Inspect every non-null relation and column ACL, including those
  on TOAST tables. Include direct grants and grants through PUBLIC, including PostgreSQL's
  default routine EXECUTE. Permit only the lane's exact commands and the catalog exceptions below.
  Reject all grant options on these objects. This covers table MAINTAIN and TRUNCATE,
  sequence USAGE, SELECT and UPDATE, and column-only privileges.
  PostgreSQL can check routine or sequence privileges through object references without schema
  name lookup. The installer checks catalog ACLs without exercising the permissions. Table
  and column checks operate independently of row-level security.
- Check `pg_catalog` ACLs regardless of schema USAGE because PostgreSQL searches that schema
  implicitly. Permit access only to PostgreSQL 17 bootstrap or initdb object OIDs below 16384
  in that schema. The exceptions are routine EXECUTE and relation or column SELECT available
  to PUBLIC at initialization. Use `pg_init_privs` entries of type `i` and the standard function
  ACL when an initdb routine has no recorded ACL. Deny executable large-object creation or
  import routines. Treat application and extension routines, relations and columns under
  `pg_catalog` as application surfaces even when their names resemble catalog objects. An
  extension initialization ACL is never a baseline grant.
- Also deny parameter grants, tablespace CREATE, foreign wrapper and server grants, large-object
  ACLs, non-bootstrap language USAGE and grant options on types and languages. Standard type
  and bootstrap language usage is compatible with the gate. These catalog exceptions permit
  ordinary PostgreSQL metadata queries and operations such as scalar calculations. Qualify
  SQL protocol use and limit it to the trusted signing workloads under the separate session
  and network controls.

PUBLIC rights apply to every login. A grant to PUBLIC has to be resolved at its source. T102
observed PUBLIC TEMP and default PUBLIC EXECUTE. A fresh server can also grant PUBLIC CONNECT
to other databases, PUBLIC USAGE on `public` and `information_schema`, and PUBLIC SELECT on
standard `information_schema` views. The object policy covers `information_schema` helpers
and views, as well as application and extension objects, even when signing logins lack schema
USAGE. Review existing routine, relation, sequence and column ACLs across all schemas. Review
routine, relation and sequence defaults for each creator so future objects preserve compatible
privileges. Qualify replacement grants for affected platform roles in isolation before planning
any deployment change. Keep a lane disabled if its platform requires incompatible PUBLIC grants
or the installer lacks authority to manage the required ACLs.
[PostgreSQL 17 privilege defaults](https://www.postgresql.org/docs/17/ddl-priv.html) ·
[System catalog schema](https://www.postgresql.org/docs/17/ddl-schemas.html#DDL-SCHEMAS-CATALOG) ·
[Initial ACLs](https://www.postgresql.org/docs/17/catalog-pg-init-privs.html) ·
[Access inquiries](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-INFO-ACCESS-TABLE) ·
[PostgreSQL 17 information schema initialization](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/catalog/information_schema.sql)

## Qualification and repeat checks

The installer verifies the zero-command profile after role and schema provisioning, then verifies
the reviewed command profile before enabling any lane. Keep admission closed while provisioning
or changing the profile. Repeat the gate before reopening after a change to the manifest,
grants, role attributes, membership, ownership, schemas, commands, database availability,
server version or extensions. Repeat it after restore or failover and verify the same frozen
profile across activation. A result describes one catalog snapshot. Serialize ACL and DDL
changes with activation and record only the deployment's qualification outcome.

Qualify role provisioning and command owners separately, including owners' helpers, pinned
search paths, protected transaction context and FORCE RLS. Review each creator's global and
schema default ACLs and revoke command PUBLIC EXECUTE in the same transaction as creation.
Confirm existing platform roles' access and denials, PostgREST schema exposure, Auth and primary
network controls. Complete T87 server, driver and diagnostic-sink qualification independently.
The fixed client messages do not configure server logging. Apply the deployment logging
profile to installer sessions and protect manifest inputs and all diagnostic sinks.
Complete the platform compatibility and end-to-end checks before activation.
[T102 qualification](signing-role-qualification.md) ·
[T87 SQL diagnostics](signing-sql-privacy.md) · [Deployment checks](signing-deployment.md)

The T102 network-free disposable runner retains the full original role proof. It then qualifies
this checker in a separate rollback-only transaction with five synthetic LOGIN roles and no
credentials. It uses a minimal compatible catalog ACL profile in that transaction, including
a standard PUBLIC routine and catalog metadata reads. Within that transaction it clears PUBLIC
grants on `information_schema` views and routines, as well as EXECUTE on fixture helpers. It
checks the empty and installed command profiles, introduces one drift per savepoint, requires
the checker's fixed rejection state, restores the valid profile and checks rollback. The catalog
regressions revoke PUBLIC schema USAGE before introducing unexpected routine, relation or column
grants. In a separate application schema where no signing login has USAGE, the fixture checks
direct and default PUBLIC routine EXECUTE, direct and PUBLIC sequence USAGE, SELECT and UPDATE,
and direct and PUBLIC relation and column-only grants. Four additional cases check direct
and PUBLIC relation and column SELECT grants on the empty synthetic table's TOAST relation
in `pg_toast`, where the logins lack USAGE. The fixture checks ACL metadata without invoking
the routines, using the sequences or accessing table rows. A client smoke test uses a stub
`psql` to check manifest transport, invalid file rejection and the fixed messages for success
and failure.
Run both through the existing verify workflow or the pinned local disposable image.

~~~bash
bash scripts/db/agent_run_authority_race.sh --signing-role-qualification
~~~

These scripts use existing Bash, psql and PostgreSQL 17. They add no dependencies and follow
the repository's [AGPL-3.0 licence](../LICENSE).
