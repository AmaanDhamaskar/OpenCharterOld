# Database development

OpenCharter's SQL migrations are in `supabase/migrations`. Each migration that adds or changes a
table ships with RLS tests. The workspace pins the Supabase CLI.

## Local setup and checks

Install Docker and the workspace dependencies, then start the local Supabase stack. This command
starts PostgreSQL, Auth, the API gateway, PostgREST and the local email inbox. It checks that the
running Auth service requires email confirmation and that verification URLs stay out of gateway logs.

```sh
pnpm install
pnpm db:start
pnpm db:migrate
pnpm test:db
```

The test runner applies pending local migrations and rolls back all test fixtures. Both commands use
the `supabase_db_opencharter` Docker container and discover its published PostgreSQL port. Set
`OPENCHARTER_LOCAL_PROJECT_ID` for both commands if your stack has a different project ID.

### Existing local Auth projects

Changing `supabase/config.toml` leaves an existing Auth container's settings in place. While you
need the current Mailpit inbox, keep that stack running and use `pnpm test:e2e:auth` to test
invitations against a disposable project. When you are ready to retire the old development inbox,
run `pnpm supabase stop --agent=no` in that project's checkout, then `pnpm db:start` with the
updated configuration. This retains the database volume and starts a fresh Mailpit inbox.

Enabling confirmation leaves existing confirmation timestamps in place. Review accounts created
while auto-confirmation was enabled before allowing those accounts to redeem invitations.

### Hosted Auth configuration

In the Supabase dashboard, open Authentication → Sign In / Providers → Email and enable
**Confirm email** before enabling membership invitations. For self-hosted GoTrue, set
`GOTRUE_MAILER_AUTOCONFIRM=false`. Supply working Auth email delivery and allow the application's
`/auth/confirm` URL in Supabase's redirect settings so invitees can complete PKCE sign-in.
Review any accounts created during an earlier period of auto-confirmation before they redeem
invitations. [Supabase password authentication](https://supabase.com/docs/guides/auth/passwords)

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
