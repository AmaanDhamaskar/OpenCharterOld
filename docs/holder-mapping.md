# Holder mapping

An authenticated company admin can approve a binding between a current verified member and a
posted OCF stakeholder row. The recipient can have any membership role. The binding uses Auth
user UUIDs, membership UUIDs and exact grant versions, and the company-qualified OCF row UUID.
The stakeholder's name and email play no part in that decision. Workspace, ledger and document
permissions continue to come from their existing policies. This migration adds no dependencies,
configuration or licensing changes. [Equity boundaries](decisions/0013-equity-boundaries.md)

## Read and decide

Both database RPCs require an authenticated Supabase session at READ COMMITTED. The database
matches the session subject to the supplied actor UUID and exact company membership. It checks the
current Auth user for email confirmation and rejects anonymous sessions and anonymous Auth users.
Keep each membership version as an exact `timestamptz` string, including PostgreSQL's microseconds.

| RPC | Inputs | Result |
| --- | --- | --- |
| `read_holder_mapping` | Company UUID, actor UUID, actor membership UUID and version, exact recipient UUID | A holder reads their own binding or SQL NULL. An admin receives a `mapping` for the requested recipient, or JSON null, and the company's decision `revision` as a decimal string. Each binding returns the company, mapping, recipient, recipient grant and stakeholder row identities and the recipient's current verification status. |
| `record_holder_mapping_decision` | Company, actor and actor grant UUID and version, recipient and recipient grant UUID and version, posted stakeholder row UUID, expected decision revision, action, mapping UUID, explicit approval | The database returns a receipt with the company, decision and mapping UUIDs, new decision revision, action, decision time and audit UUID. |

The caller presents the precise action, actor grant, recipient grant and stakeholder for human
confirmation and supplies `p_approved = true` only for that confirmation. For `assign`, send NULL for
`p_mapping_id`. For `revoke`, use the assignment UUID returned by the admin lookup and keep its exact
recipient and stakeholder identities. A revoked mapping still counts as a decision for the revision
check. Preserve the revision as a decimal string or exact integer throughout the request. A revision
change invalidates the open confirmation, including if a conflicting mapping was assigned and then
revoked before the request arrived. Refresh the targets and obtain a new confirmation.

The database serializes decisions per company, locks both grants and Auth rows, and checks the
current identities, decision revision and tenant-local stakeholder type again. Each accepted action
inserts an append-only decision and an audit entry in one transaction. Assignment reserves both
the user and stakeholder within the company. Revocation only applies to the exact current
assignment. Denials and audit failures leave the decision revision unchanged. The RPC returns
`42501` for unavailable caller authority, `22023` for malformed decisions, `25000` for unsupported
isolation, `P0002` for stale or missing targets or revisions, and `23505` for assignment conflicts.

Only verified, non-anonymous company admins can read holder mapping entries in the shared audit
log. Each entry records the company, actor, action and time, with a distinct opaque decision
reference as `resource_id` and empty `details`. The restricted decision journal holds the
association and the reference that links it to the audit entry.

A grant edit or removal retires its mappings through the current membership join. Restoring the
old role or scopes advances the grant version again, and a rejoin gets a fresh UUID. An admin may
assign a new mapping after either change. When the recipient's verification alone is withdrawn,
the holder lookup denies access. The admin lookup retains the grant's reservation with
`recipient_verified: false` so the admin can revoke it.

## T38 authorization contract

- Take the company, user, exact current membership UUID and full membership version from the
  authenticated server session and database. Validate the JWT subject and anonymous claim and
  check the Auth row's current email confirmation and anonymous state. Authorize using the
  holder's own recipient identity even when the session also has admin privileges.
- In the same statement snapshot as projection reads, resolve
  `opencharter_private.current_holder_assignments(company_id, session_user_id, NULL)` through an
  owner-controlled boundary. It matches the company, recipient, exact current grant, posted
  `STAKEHOLDER` row UUID and absence of an explicit revocation. Require exactly one result and
  compare its grant UUID and full version with the session grant. The helper evaluates grant
  reservations and the caller must apply the Auth verification checks.
- Select holdings by following that exact tenant-local row to its OCF ID. Recheck the company,
  user, grant UUID, grant version, mapping UUID and stakeholder row UUID at each subsequent
  projection or document authorization. Treat an absent, unverified, retired, revoked, or
  replaced assignment as a denial. Open forms, cached receipts and previously issued document
  references are insufficient for subsequent access.
- Any T38 action that performs an audited access or returns content across a separate authorization
  statement must recheck under the same lock order as the decision RPC, using READ COMMITTED
  and a fresh check after lock acquisition. Take the company row lock first, then hold the
  recipient grant and Auth row against concurrent edits through authorization. Check the
  document's independently authorized exact version and privilege boundary in that operation.
  A binding by itself confers no vault access.

The SQL role policies are covered by `supabase/tests/holder_mapping.sql`. The concurrent decision
tests use `bash scripts/db/holder_mapping_races.sh` with a disposable, network-disabled database.
