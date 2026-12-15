# Opening a shared Equity scenario

After recording approval, T45 can give the recipient this relative link.

```text
/equity/shared?companyId=<company-uuid>&requestId=<approved-share-request-uuid>
```

Use the canonical lowercase UUIDs from the recorded request. Use a regular HTML
link or copy the URL for the recipient to open directly. The link requires
exactly one of each query parameter. The page opens the share after client
navigation commits or a prerendered document becomes active. The open requires
a same-origin request and the signed-in user's current workspace. If prompted
to sign in, open the same link again afterward.

The route passes the verified workspace and the user's exact current grant,
including its full UTC precision, to `openSharedScenario({ actor, requestId }, signal?)`
from `apps/web/lib/equity/shared-scenario-reader.ts`. Keep the grant, authorization
material, scenario inputs and ledger rows out of the link and diagnostics.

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

The route validates the stored envelope against T40 and recomputes the result on
the server. Ledger-based inputs use only the exact saved prefix. An approved
hypothetical opening uses its explicit assumptions after authorization of the
saved snapshot. T130 renders the result under the saved scenario name. The
document and Next.js router payload carry the page shell and link identifiers.
A separate, uncached POST returns the server-rendered result for the current
view. The view clears its result before browser history can retain the
document. Returning through the router or browser history requires a fresh
authorized and audited open. The recipient can inspect results and exact
figures. Failed reads and unsupported versions show an unavailable message.
T45 owns the workflow for confirming, sharing and revoking access.

## Deployment

Use the existing public Supabase configuration and the T43 and T122 migrations.
The Data API must use commit-only mode as described in
[scenario security](scenario-security.md#deployment-and-verification).
The workspace and historical reads reuse the existing
[T122 grant check](equity-workspace-grant.md) and
[T80 ledger reader](equity-reading.md). They add no configuration or dependencies.
Application changes use the repository's AGPL-3.0-or-later licence.
