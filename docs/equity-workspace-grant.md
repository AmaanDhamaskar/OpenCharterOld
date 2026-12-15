# Exact Equity workspace grant

Migration `20261201003500` adds `read_equity_workspace_grant` for the T110 scenario
share adapter. It verifies the current default company and the caller's precise
membership grant in the same read-committed statement snapshot. The existing
`get_default_company_id` rule still picks the lowest membership company UUID. A
new lower company can therefore invalidate a check while the original membership
remains intact.

## T110 request and response

Immediately before dispatching an operation or releasing metadata, POST to
`/rest/v1/rpc/read_equity_workspace_grant` with the original authenticated
Supabase bearer. Map the verified actor's `companyId`, `userId`, `membershipId`
and `membershipUpdatedAt` to these fields:

```json
{
  "p_company_id": "00000000-0000-4000-8000-000000000001",
  "p_actor_id": "00000000-0000-4000-8000-000000000002",
  "p_membership_id": "00000000-0000-4000-8000-000000000003",
  "p_membership_updated_at": "2026-12-01T12:34:56.123456+00:00"
}
```

Success returns one JSON object:

```json
{
  "company_id": "00000000-0000-4000-8000-000000000001",
  "user_id": "00000000-0000-4000-8000-000000000002",
  "id": "00000000-0000-4000-8000-000000000003",
  "updated_at": "2026-12-01T12:34:56.123456+00:00",
  "role": "member",
  "workspace_scopes": ["equity"]
}
```

The input version is a PostgreSQL `timestamptz` and is compared at full
microsecond precision. The output is UTC with `+00:00` and includes the stored
fractional precision. Keep the timestamp as a string and compare equivalent UTC
spellings at full precision. Validate the returned company, user, grant and
version against the expected actor. Use the role and workspace scopes to check
the permission for the particular operation. All five membership roles can
verify their own exact grant. Keep T43 and T106 authorization and auditing in
place for the share operation itself. This read performs no writes.

## Denial and deployment

The caller needs an authenticated session, a signed subject equal to the expected
user UUID, the JSON boolean `is_anonymous: false`, and an active, email-confirmed,
non-anonymous Auth user record. A ban blocks access until its expiry. An
authenticated call with an ineligible account or a missing, foreign, stale or
non-default grant receives `42501` (PostgREST 403) and no grant data. Database
roles without execution access receive a permission error. Calls outside
read-committed isolation receive `25000`. Invalid UUID or timestamp encodings
can fail during argument parsing. T110 should stop dispatch or disclosure on
any error or unexpected response.

The public RPC reads memberships under caller RLS. Its private helper reads
only the caller's Auth eligibility and returns a boolean. A successful RPC
confirms the snapshot used for that statement. Later operations retain their own
authority checks. Apply the migration through the existing Supabase workflow
using the default read-committed isolation. Configuration, dependencies and
licensing are unchanged.
