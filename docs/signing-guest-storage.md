# Private signing guest credential storage

## Invitations

The `opencharter_private.signing_guest_invitations` table holds the stored-invitation
verifier from [ADR 0034](decisions/0034-guest-credentials.md) and the scope, version,
expiry and lifecycle metadata needed to redeem or invalidate it. The verifier is a
unique canonical 32-byte Base64url value. Keep bearer links, nonce and tag material,
codes, contact addresses, IP evidence, event payloads and document content outside
this table. The browser, PostgREST roles and `service_role` have no direct access.
This migration adds no endpoint.

The tenant-qualified foreign key requires the assignment in the exact immutable
envelope review, with matching envelope purpose, mode and recipient role. The
credential purposes are:

| Purpose | Eligible assignment | Attempt |
| --- | --- | --- |
| `sign` | Standard or sealed signing signer | None |
| `view` | Standard secure-send viewer | None |
| `final-confirmation` | Sealed signing signer | Required |

The scope tuple and verifier are immutable. The database stamps issuance with its
clock. Expiry represents the authenticated token's integer UTC milliseconds and
must be strictly later than issuance. Expiry is exclusive. A new row starts
unconsumed and valid until expiry, consumption or invalidation. Consumption can
occur once and before expiry. Supersession and revocation are mutually exclusive,
terminal dispositions. Both can apply to an already consumed invitation, including
after expiry, and preserve its original consumption timestamp. Stored times cannot
predate the preceding lifecycle event or lie in the future. The table retains
invalidated rows.

## Issuance, redemption and replacement contract

The later authorized service must use the same lock order for issuance,
redemption and replacement. Lock the live authorization and affected scope,
including the envelope and assignment, and lock any invitation it changes.
Recheck the current reviewed revision, administrator authorization, recipient and
approved grant, mailbox/contact version, eligible stage and deadline under those
locks. In initial signing, include any applicable serial signer eligibility. For
`final-confirmation`, require the exact live pinned attempt, frozen signing
prefix, candidate manifest and certificate assignment, and confirm that individual
signing finished and final confirmation is still eligible. Replacing a candidate
or certificate creates a fresh attempt and requires fresh credentials. The
attempt UUID in this table records scope. The service verifies the actual pin
and the stage against live state. See [ADR 0033](decisions/0033-sealed-finalization.md).

Before looking up a redemption, validate the credential with the configured
company, expected purpose, active key version and trusted time as specified by
ADR 0034. Look up the row by that company and the derived stored verifier.
Under lock, match all authenticated scope fields, including the exact attempt
or its absence, authenticated expiry and configured versions to the row. Read
trusted time after locking and require `issued_at <= now < expires_at` with every
lifecycle field empty. Consume the row and create its challenge in one
transaction. A replay cannot create a second challenge. Enforce challenge
issuance and attempt limits across invitations and resends for the exact tenant
and assignment.

When reissuing, hold the same scope locks and perform replacement in one
transaction. Supersede affected live invitations, invalidate every affected
challenge and session, and install a fresh verifier. Invalidate downstream
credentials even when their parent invitation has been consumed or has expired.
Apply the same downstream invalidation on revocation or loss of eligibility and
recheck the live grant at each subsequent protected use. Keep lookup and
mutation behind the authorized private service.
Return a generic unavailable response and omit credentials, verifiers,
identities and underlying database errors from logs and traces.

This migration adds no configuration or dependencies. The later service uses
the existing dedicated worker key `APP_SIGNING_GUEST_KEY` and coordinated key
version from ADR 0034. It requires reissue under fresh authorization after key
rotation. Repository licensing remains AGPL-3.0-or-later.
