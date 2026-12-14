# Database development

OpenCharter's SQL migrations are in `supabase/migrations`. Each migration that adds or changes a
table ships with RLS tests. The workspace pins the Supabase CLI.

## Local setup and checks

Install Docker and the workspace dependencies, then start the local Supabase stack. `pnpm db:start`
requires Linux Docker Engine 28 or later, including Docker Desktop with a Linux engine and a local
Unix socket. The loopback check assumes Docker's default bridge routing. The launcher starts
PostgreSQL, Auth, the API gateway, PostgREST and Mailpit on a dedicated bridge. It checks that every
published host port binds to `127.0.0.1`, that Auth requires email confirmation and that verification
URLs stay out of gateway logs.

```sh
pnpm install
pnpm db:start
pnpm db:migrate
pnpm test:db
```

The test runner applies pending local migrations and rolls back all test fixtures. Both commands use
the `supabase_db_opencharter` Docker container and discover its published PostgreSQL port. Set
`OPENCHARTER_LOCAL_PROJECT_ID` for both commands if your stack has a different project ID.

### Verification logging preflight

One 30-second deadline covers Kong's reload, Auth health, the verification probes and log
collection. The launcher checks the current Kong workers and waits for a startup record from the
new configuration for each worker before sending a verification probe. The Auth browser runner's
cancellation also stops preflight work.

The launcher allows up to ten synthetic verification attempts. Each request uses a fresh invalid
marker, a two-second timeout and a dedicated connection. The launcher does not follow redirects.
Before retrying an unexpected status or accepting HTTP 303, it waits for Docker to collect the
specific request's fixed completion record on both stdout and stderr and checks both streams for
probe markers. Kong emits each record with a launcher-generated check ID when the verification
path and attempt header match. A refused connection can be retried because the request did not
reach Kong. Uncertain delivery, logged probes, unreadable logs, unconfirmed worker turnover and
missing log records fail preflight with fixed diagnostics. The Auth browser runner checks for
logged verification requests again after the tests finish or are interrupted.

Kong keeps the Docker stderr pipe open for completion records across reloads while ordinary error
logging stays disabled. If an older launcher already discarded that pipe, preflight fails closed
until the gateway container restarts.

A disposable loopback run injected a connection failure and HTTP 503 after Auth passed its health
check. The preflight recovered when the running gateway returned a clean redirect. Synthetic tests
cover stalled reloads, overlapping worker generations, either log stream falling behind the other,
and a logged probe from a failed response appearing after a delay. The specific cause of the
earlier hosted failures is unknown. The preflight uses the workspace's Supabase CLI 3.5.0, its Kong
2.8.1 gateway and Node 24 APIs. The launcher configures the checks inside the running Kong container.

### Existing local projects

Use `pnpm db:start` again to reuse an existing stack that passes these checks. The launcher uses
the `opencharter` project in `supabase/config.toml`. It refuses unsafe containers and network or
volume conflicts before starting. New database volumes carry a checkout label that persists when
Supabase stops. For a project owned by a different checkout, run the command from its owning
checkout or ask its owner to resolve the conflict. Use `pnpm test:e2e:auth` for invitation tests
against a disposable project while you still need the existing inbox.

To move your own older `opencharter` stack to loopback, verify that its containers and database
volume belong to your local project. When you are ready to replace its Mailpit inbox, run
`pnpm supabase stop --project-id opencharter --agent=no` in its checkout. If the stop leaves an
unused network named `supabase_network_opencharter`, inspect it and remove it with
`docker network rm supabase_network_opencharter` only after confirming it belongs to that project
and has no attached containers. Keep the database volume and start a fresh inbox with `pnpm db:start`.
The same stop and start procedure applies when changing local Auth settings, which take effect on
container creation.

The Supabase CLI can leave a database volume with a project label but no checkout label. The
project name alone cannot show which checkout created it. If you already verified that
`supabase_db_opencharter` contains this checkout's data, use
`pnpm db:start --adopt-retained-volume`. Docker keeps the original volume labels, so supply the
flag each time you start a project with that legacy volume. If you are unsure where it came
from, leave it in place and use the disposable browser tests. The flag requires matching
project metadata and a local volume with default driver options. Any checkout label on the
volume must match the current checkout.

If startup fails its port checks, the launcher stops the containers created during that attempt
and keeps the database volume. Review the stopped project containers with
`docker container ls --all --filter label=com.supabase.cli.project=opencharter`. After fixing the
configuration, remove only the stopped containers created by that attempt with
`docker container rm <container-id>`, then rerun `pnpm db:start`. If the launcher reports it
could not verify cleanup, check for and stop any containers created by the failed attempt before
retrying.

Only one `pnpm db:start` can run in the checkout at a time. If a startup was interrupted and the
launcher reports an existing lock, confirm the previous command has exited, then remove the
empty lock directory with `rmdir supabase/.temp/opencharter-start.lock` before retrying.

Enabling confirmation leaves existing confirmation timestamps in place. Review accounts created
while auto-confirmation was enabled before allowing those accounts to redeem invitations.

### Hosted Auth configuration

In the Supabase dashboard, open Authentication → Sign In / Providers → Email and enable
**Confirm email** before enabling membership invitations. For self-hosted GoTrue, set
`GOTRUE_MAILER_AUTOCONFIRM=false`. Supply working Auth email delivery and allow the application's
`/auth/confirm` URL in Supabase's redirect settings so invitees can complete PKCE sign-in.
Review any accounts created during an earlier period of auto-confirmation before they redeem
invitations. [Supabase password authentication](https://supabase.com/docs/guides/auth/passwords)

Set `NEXT_PUBLIC_SUPABASE_URL` to the canonical HTTPS API origin, or an HTTP loopback origin for
local development. It takes an origin without a path, query or fragment. The web app's server-side
Supabase SDK requests, including Auth token exchange and refresh and PostgREST queries, require
direct responses from that origin and fail on HTTP redirects, including same-origin redirects.
Configure gateways and reverse proxies to handle `/auth/v1/` and `/rest/v1/` directly. Use the final
HTTPS origin if an alias or HTTP listener redirects there, and handle any path rewrites upstream
without sending a redirect to the app.

The email verification link still uses browser navigation to Supabase Auth and then to the allowed
application callback. The callback's SDK code exchange requires a direct API response. This uses
native Fetch with the existing MIT-licensed `@supabase/ssr` 0.12.7 and `@supabase/supabase-js` 2.120.0.
The existing environment variables and session client API stay the same.

## Hosted integration checks

Use a dedicated Supabase test project with an empty application schema, a direct connection or
session pooler URL with DDL permission, Python 3 and PostgreSQL's `psql` client. Supply
`OPENCHARTER_TEST_DB_URL` through the environment. The connection requires TLS and also accepts
`sslmode=verify-ca` or `sslmode=verify-full` in the URL. Set `PGSSLROOTCERT` if you use a custom CA.

```sh
pnpm test:db --remote
```

The runner aborts if the public schema already contains application tables. It applies the
migrations and fixtures in one transaction and rolls back on completion or disconnection. The
runner suppresses connection diagnostics that may contain credentials.

For a deployment, supply `SUPABASE_DB_URL` in the environment and run `pnpm db:migrate --remote`.
Use a direct PostgreSQL or session pooler URL with a nonempty, URL-encoded password. The runner
passes connection fields through the Supabase CLI's PostgreSQL environment settings and records
applied migrations in Supabase's migration history. It requires TLS and defaults to
`sslmode=require`. Use `sslmode=verify-full` for server identity verification or
`sslmode=verify-ca` for certificate-chain verification. Supported URL query parameters are
`sslmode`, `sslrootcert`, `sslcert`, `sslkey`, `sslpassword`, `connect_timeout`, and
`application_name`. Each parameter may appear once. The runner uses only the password from
`SUPABASE_DB_URL`.

## Tenancy contract

- The `companies` primary key is `id`. Its generated `company_id` equals `id`. Child tables
  reference `companies.id` and use their own `company_id` for access control.
- Memberships bind one Supabase Auth user to one company and one role. A company member can see the
  company name and their own membership. Admins can also rename their company and see its
  memberships, invitation metadata and audit log. Read invitations with an explicit column
  projection. Only the backend can query `token_hash`.
- After verifying the signed-in user, the workspace calls `get_default_company_id()` to discover
  its company. This authenticated-only function takes no arguments, runs under the caller's RLS
  policies and returns the first company ID in ascending UUID order for `auth.uid()`, or `null`.
  Membership details and company names are queried by both the verified user ID and the chosen
  company ID. Access administration and invitation issuance use the requested company ID and
  require an admin membership there.
- Use `opencharter_private.is_member(company_id)`, `has_role(company_id, roles)`,
  `has_scope(company_id, scope)` and `can_see_privileged(company_id)` in RLS policies. The schema
  stays outside the Data API's exposed schemas. The helpers resolve the caller with `auth.uid()`.
- Normal Auth sessions can read events in the caller's assigned scopes. Privileged events also
  require the admin or counsel role. The backend appends events and audit entries. Both tables
  reject updates and deletion, including operations by the table owner.
- A trusted bootstrap or a narrowly scoped database function manages membership and invitation
  writes. Triggers record the tenant, actor and before/after permission state in the audit log,
  excluding invitation emails and hashes. A system operation without a user session records a
  null actor.
- Invitation emails are trimmed and lowercased. Store the lowercase hexadecimal SHA-256 digest of
  the random invitation token in `token_hash`. Invitations expire after seven days by default.
  `accepted_at` and `revoked_at` are nullable and mutually exclusive. Either transition is
  permanent. The guest role is available for invitations and uses a dedicated access flow as
  described in [architecture](ARCHITECTURE.md#4-access-control).

| Role    | Eligible workspace scopes                                                          |
| ------- | ---------------------------------------------------------------------------------- |
| Admin   | All six, regardless of assignments                                                 |
| Member  | Assigned scopes from record, equity, legal, compliance, governance and fundraising |
| Counsel | Assigned legal, governance, equity and fundraising                                 |
| Finance | Assigned compliance and equity                                                     |
| Advisor | Assigned fundraising                                                               |
| Guest   | None. Resource access uses single-purpose tokens.                                  |
