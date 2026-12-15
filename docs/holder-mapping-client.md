# Web holder mapping client

The server-only adapter in `apps/web/lib/equity/holder-mapping.ts` calls the
[T81 holder mapping RPCs](holder-mapping.md) with the live verified Supabase session.
Supply the selected company, actor and exact actor membership UUID and timestamp from
server-side workspace context. The adapter checks the selected company and actor against
the current session. T81 proves the company, authenticated role, non-anonymous identity,
email verification and exact actor grant on each call. The holder can look up their own
assignment with any workspace scopes. A company administrator can look up their own
assignment or one specified recipient and gets the current company mapping revision.

`readHolderMapping` defaults the recipient to the actor. It returns `kind: "holder"` with
a binding or null, or `kind: "admin"` with a binding or null and the revision. Treat these
as snapshots. PostgreSQL timestamps retain their UTC spelling and microseconds, and
revisions remain decimal strings. An administrator can see a reserved mapping with
`recipient_verified: false` and revoke it while the recipient's exact grant is current.

## T39 confirmation

Load the exact actor and recipient grants from current server-side membership context. Load
the selected posted stakeholder row through an authorized server path. Show the verified
identities, stakeholder, prior assignment and the effect of the proposed change to the
administrator before confirmation. Bind the confirmation to the company, actor, action,
recipient, both grant IDs and full versions, stakeholder row UUID, prior mapping UUID
(or null for assignment) and the admin lookup revision. Keep the snapshot server-bound
and scoped to the authenticated request context. Supply `approved: true` to
`decideHolderMapping` only on the explicit authenticated confirmation action for that
snapshot. Carry identifiers and confirmation data through the server request body.
A reload or revision change requires fresh confirmation.

The adapter checks the admin snapshot and sends one caller-authenticated decision POST.
T81 validates the recipient grant and eligibility, stakeholder row, prior mapping and
expected revision again under its transaction locks. It records the decision and the
restricted audit entry atomically. The adapter re-verifies the session and checks the
durable T81 audit row under the same caller's RLS permissions. The query uses the
company, opaque audit ID and fixed holder-mapping resource type. The GET requests
`Prefer: timezone=UTC` so PostgREST uses the same timezone as the T81 receipt even
when the database defaults to another timezone. Exactly one row must match the
receipt's audit ID, company, actor, action and full decision timestamp, including
microseconds. This binds confirmation to the specific committed decision, including
when another admin revokes the same mapping after a rollback. The adapter then reads
the current state with the same actor grant. That read must return the receipt's
revision and the exact verified mapping for assignment or null for revocation. A change
detected before dispatch invalidates the confirmation. A missing or mismatched audit,
lost or malformed receipt, or ambiguous confirmation produces `uncertain`. Refresh
the authorized state before presenting another decision. The adapter never retries a POST.

## T38 authority at delivery

Before delivering holdings or a document, T38 must independently recheck the current
verified session, tenant, holder grant ID and full version, mapping ID and stakeholder row.
Resolve the mapping and restricted holdings projection in the same authorization
snapshot. Recheck the exact authorized document version and its privilege boundary
when delivering a document. A mapping or receipt carries no authority for a subsequent
request. Follow the [T38 database authorization contract](holder-mapping.md#t38-authorization-contract).

## Configuration and limits

The client uses the existing runtime Supabase URL and public project key with the
verified caller bearer. The client uses fixed RPC paths with JSON POST bodies and a
fixed audit table path for the scoped GET. All calls use `no-store`, redirect denial,
a ten-second overall deadline and a 4 KiB body limit per response. PostgREST reports
one row for scalar results, including SQL NULL serialized as JSON null. An optional
abort signal cancels in-flight work. Errors contain
fixed messages apart from their stable codes, and the adapter emits no logs.
There are no new configuration settings, external dependencies or licensing changes.
