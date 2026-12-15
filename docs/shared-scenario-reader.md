# Opening a shared Equity scenario

T45 server code can call `openSharedScenario({ actor, requestId }, signal?)` from
`apps/web/lib/equity/shared-scenario-reader.ts`. Derive `actor` from the verified,
signed-in workspace and the recipient's own current grant. Supply `companyId`,
`userId`, `membershipId` and `membershipUpdatedAt` with its full UTC precision.
Use the company and share request UUIDs as link parameters. Keep the grant,
authorization material, scenario inputs and ledger rows out of the link and
application diagnostics.

The recipient needs ordinary Equity ledger read permission and the approved share.
T122 independently verifies the live default company and exact grant using the
original bearer. T43 decides whether that caller can open the requested scenario,
including the owner and approver grants, expiry and revocation. The request UUID
selects the exact approval. T43 returns the immutable scenario, whose validated
receipt is compared across both opens.

## Preparing the saved revision

T43 opens the share before the ledger read and again after preparing the historical
prefix and rechecking the T80 snapshot. Both calls use the exact request UUID and
original bearer. Each successful call commits a T43 audit entry, for two entries
on a successful server open. An earlier entry can commit even if a later check
denies disclosure. T122 verifies the session, default company and grant before the
opens and checks them again before disclosure.

The reader returns `{ scenario, ledger }` to trusted server code. `scenario`
contains the approved metadata and envelope. `ledger` carries only the company
ID, exact saved revision and ordered OCF prefix. Revision zero produces an empty
prefix. T80 checks the complete bounded snapshot, row continuity, session, grant
and head. Later postings are excluded from the result. The entire operation
shares T80's ten-second deadline and supports cancellation. Responses with
ambiguous framing, rollback indicators or a failed audit stop the read.

T45 validates the version-specific T40 contract and recomputes the simulation
with this prefix on the server. Render the approved read-only result and safe
display metadata. Keep the raw envelope and ledger server-side. The recipient
path has no save, share-management or posting action. Treat a failed read as
unavailable to the recipient. The reader returns fixed error codes.

## Deployment

Use the existing public Supabase configuration and the T43 and T122 migrations.
The Data API must use commit-only mode as described in
[scenario security](scenario-security.md#deployment-and-verification).
The workspace and historical reads reuse the existing
[T122 grant check](equity-workspace-grant.md) and
[T80 ledger reader](equity-reading.md). They add no configuration or dependencies.
Application changes use the repository's AGPL-3.0-or-later licence.
