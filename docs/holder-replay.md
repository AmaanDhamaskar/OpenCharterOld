# Private holder replay

T96 gives the trusted worker the ordered OCF inputs for a single holder projection. The worker
keeps these inputs in memory and passes their payloads in ledger order to the T20 calculation.
T38 returns the selected holder's own positions. Mapping decisions and their audit entries remain
with the [holder mapping RPCs](holder-mapping.md).

## Verify the holder

Use the original caller's bearer to verify the current Supabase Auth session and exact company
grant. Apply the T88 claim rule. Require the verified subject to match the recipient UUID and
accept an omitted legacy `is_anonymous` claim or the JSON boolean `false`. Require a confirmed,
non-anonymous Auth user. Use that same bearer to call `read_holder_mapping` for the caller's own
recipient UUID, including for admins. Check the returned company, recipient, grant UUID and
version, mapping UUID, and stakeholder row UUID against the authority used for the request.

Only the worker's service role can call the replay RPCs. Use the verified server context to build
the arguments below. Construct `p_verified_claims` from the verified subject `sub` and, if present,
the original `is_anonymous` claim. Send only these claims. Keep the bearer and service credential
out of RPC arguments and all logs.

- `p_company_id` and `p_recipient_id` identify the authenticated holder in one company.
- `p_membership_id` and `p_membership_updated_at` identify the exact current grant. Preserve the
  database timestamp at microsecond precision.
- `p_mapping_id` and `p_stakeholder_id` identify the live assignment and the exact posted
  `STAKEHOLDER` row. Use its database row UUID, then use `stakeholder_ocf_id` from the result to
  select positions in the replay output.

Each replay read uses one READ COMMITTED statement snapshot for the current Auth row, exact
grant, single live mapping, posted stakeholder row, and ledger. A grant edit, removal or
replacement invalidates the captured grant. A revoked or replaced mapping invalidates the
captured mapping. Scopes continue to control direct access to the ledger and vault.

## Read and confirm one complete ledger

Call `read_holder_replay_page` with offset zero and SQL NULL for `p_ledger_revision` and
`p_row_count`. It returns one JSON object containing the bound company, recipient, membership ID
and timestamp, mapping ID, stakeholder row UUID and `stakeholder_ocf_id`, plus `ledger_revision`
(an exact decimal string), `row_count` (an integer), `offset` and `objects`. Each object carries
`ledger_revision`, `position` and `payload`. The head identifies an immutable posting revision and
the database compares the ledger row count with the total declared sizes of the committed
postings. Each page contains up to 250 rows, in revision and position order, from a ledger of at
most 5,000 rows. A live posted stakeholder implies a nonempty ledger.

Validate the full response shape, binding, head, count, offset and page length. Pass the head
and count from the first page on every continuation and advance by the number of objects returned.
Verify revision and position continuity across pages and require that the final row reaches the
head and the assembled count matches. The SQL call rejects a changed head or count. Bound transport
and parse work using the existing Equity ledger limits and validate the exact OCF payloads before
replay. Keep pages, identity bindings, and unfiltered replay output inside the worker and out
of browser responses, caches, model input, and logs. [Equity ledger limits](equity-reading.md)

Prepare the restricted projection first. Immediately before releasing it, verify the original
bearer again and call `confirm_holder_replay` with the same grant, assignment, verified claims,
head and count. At READ COMMITTED, the RPC takes the company lock used by mapping decisions and
posting, then locks the recipient grant and Auth row against writes. Fresh checks under those
locks verify the holder and ledger. Release the projection only after a successful committed
`true` response and while the request remains active. Authority is verified at that database
boundary and can change after the transaction ends. Require separate current vault authority
and the existing access audit for any subsequent document delivery. [Vault download](vault-download.md)

Treat mismatched data, incomplete reads, cancellation or denial as a failed projection. The RPCs
use `42501` for unavailable authority, `P0002` for a changed or incomplete ledger, `22023` for
invalid pagination or confirmation inputs, `54000` for the ledger row limit, and `25000` for
unsupported isolation. Report a fixed failure message to the caller.

Apply migration `20261201002900_holder_replay_authority.sql`. It uses the existing PostgreSQL 17
and Supabase service credentials. The migration adds zero configuration or dependencies.
OpenCharter's AGPL-3.0-or-later licence applies. The rollback-only SQL suite exercises privileges,
identity and paging. `bash scripts/db/holder_mapping_races.sh` checks competing sessions in a
disposable local database with networking disabled.
