# Holder instrument references

The holder view can discover document versions attached to its own posted OCF issuances. An
eligible reference comes from T24 instrument evidence in the approval and posting journal, linked
to the issuance's exact tenant-local transaction row and OCF security ID. The vault version must
belong to the cited document in the same company. The document must be nonprivileged, in Equity,
and independently visible to the holder under the existing vault scope rules. A holder can still
use the T38 positions projection when their list of authorized instruments is empty.
[Posted evidence](equity-reading.md#include-authorized-posted-evidence) · [Holder replay](holder-replay.md)

Discovery supports stock, warrant, convertible and both equity compensation issuance types in
OCF 1.2.1. It uses the issuance's own stakeholder reference. It ignores raw source fields and
does not follow transfers, exercises, conversions or other settlement transactions to parent
evidence. A security ID must identify one issuance within the company. The list omits ambiguous
links, including repeated instrument links on one issuance and a version also cited as a consent,
parent evidence or evidence for another holder. Multiple issuances to the same holder can cite
one instrument version. Later vault versions do not replace the version cited by the posting.

## Call from the trusted worker

Use the original bearer to verify the current Supabase Auth session and exact company grant. Use
that same bearer to read the user's own T81 mapping. Follow the T96 contract for supplying only
the verified subject and original anonymous claim, if present, as `p_verified_claims`. Never
trust company, employee, grant, stakeholder or claim fields from a browser selection.
[Holder mapping](holder-mapping.md#t38-authorization-contract) · [Verify the holder](holder-replay.md#verify-the-holder)

| Worker RPC | Arguments | Result |
| --- | --- | --- |
| `list_holder_instruments` | `p_company_id`, `p_recipient_id`, `p_membership_id`, `p_membership_updated_at`, `p_mapping_id`, `p_stakeholder_id`, `p_verified_claims` | The exact binding and a `references` array in posting and issuance order. |
| `confirm_holder_instrument` | The same binding and claims, plus `p_issuance_row_id`, `p_security_id`, `p_document_id`, `p_document_version_id` from the selected reference | The exact binding and a single matching reference. |

Both RPCs return JSON containing `company_id`, `recipient_id`, `membership_id`,
`membership_updated_at`, `mapping_id`, `stakeholder_id` and `references`. Entries contain
only `issuance_row_id`, `security_id`, `document_id` and `document_version_id`. Preserve the
full microsecond grant timestamp. The database checks the live confirmed, non-anonymous Auth user,
the exact grant and one current mapping. At READ COMMITTED it locks the company first, then the
grant and Auth user, then relevant document rows in document UUID order. It checks the binding
again after acquiring the company, membership and Auth locks, and checks current catalog
eligibility under the document lock. Confirmation waits for a concurrent posting that holds the
company lock. If the posting cites the same instrument version as consent, confirmation returns
`P0002` without recording a success audit. Reference reads use the existing 5,000-row ledger
bound and limit the reference JSON array to 16 MiB.

Validate the complete response, including every binding field and the exact selected tuple. Use
confirmation before the existing M1 audited vault retrieval. Check the original bearer and
confirm the same binding, instrument and exact version again immediately before delivery, while
the request is active. Release bytes only after the committed authorization and the M1 retrieval
audit have succeeded. Authority can change after the final database transaction ends.
[Audited vault download](vault-download.md)

Each successful RPC records an audit event with the tenant and recipient as actor. Discovery
records an opaque reference and empty details. Confirmation records the document ID and
exact version ID. Reading these entries requires a current tenant admin grant, a non-anonymous
session and a confirmed, non-anonymous Auth user with no active ban or soft deletion. An audit
failure prevents a successful result. Denials carry SQLSTATE `42501` for
missing authority, `P0002` for an unavailable reference, `22023` for an invalid selection,
`25000` for unsupported isolation and `54000` for a limit. Return a fixed caller-facing
failure and keep the binding, audit internals, service credential and bearer out of logs.

Apply `20261201003300_holder_instruments.sql` on the existing PostgreSQL 17 and Supabase stack.
The RPCs use the existing service-only credential and normal commit-only PostgREST calls. There
are no additional settings or dependencies. OpenCharter's AGPL-3.0-or-later licence applies.
`pnpm test:db` runs rollback-only fixtures. `bash scripts/db/holder_mapping_races.sh` checks
competing changes using a disposable, network-disabled database.
