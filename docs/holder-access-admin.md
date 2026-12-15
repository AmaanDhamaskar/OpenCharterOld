# Administrator holder access

Company administrators can open `/equity/holder-access` in their current workspace. Look up a
current recipient by exact email address or membership UUID. If multiple current memberships share
an email address, use the intended membership's UUID. For a recipient with no assignment, select
the posted stakeholder by name and OCF ID. Review the email, user and membership UUIDs, posted
stakeholder row UUID, and the effect. For an existing assignment, review the exact mapping before
revoking it. A reserved assignment whose recipient is no longer verified can still be revoked when
the recipient's membership grant is current.

Each decision requires its own approval checkbox and submission. Selection and cancellation perform
reads only. The confirmation is bound on the server to the verified session, both current membership
UUIDs and exact versions, the posted ledger revision and row, the holder-mapping revision, the action
and the prior mapping. A reload starts a new lookup. A changed grant or revision requires a fresh
review. The route keeps identifiers in authenticated forms and response bodies.

The route uses the caller-scoped membership access listing, the
[bound Equity ledger reader](equity-reading.md#carry-an-exact-grant-and-revision-into-a-web-operation),
and the [holder mapping client](holder-mapping-client.md). A confirmation uses one decision request.
The client verifies the matching restricted audit entry and the current mapping before reporting
success. If confirmation is uncertain, use a fresh authorized lookup to check the resulting state.

T39 uses the current mapping as an input to its separate holder projection. It must recheck the
verified holder, exact membership version and assignment on each access. Holder document delivery
also requires independent document authorization. Company-wide ledger reads require a separate
Equity grant.

The page uses existing Supabase and Next.js configuration. Deploy multi-instance Next.js builds
with the framework's shared Server Action encryption configuration and use the same build for
review and confirmation. There are no new dependencies or licenses. The application remains under
AGPL-3.0-or-later.

Run `pnpm test:e2e:auth` to check the route against the disposable authenticated Equity browser fixture.
