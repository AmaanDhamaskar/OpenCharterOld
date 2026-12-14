# Equity export authorization

T31 uses `public.authorize_equity_export` after reading a complete
[T25 ledger snapshot](equity-reading.md). Call the RPC by POST with the same authenticated
user's bearer and the company, actor and grant captured for that snapshot. Keep database
revisions as decimal strings on the wire and preserve the exact membership timestamp, including
microseconds.

| Argument | Meaning |
| --- | --- |
| `p_company_id` | Exact company UUID |
| `p_actor_id` | User UUID matching the verified session subject |
| `p_membership_id` | Exact current membership UUID |
| `p_membership_updated_at` | Exact, finite T58 membership version |
| `p_ledger_revision` | Nonnegative bigint for the exact current ledger head, or zero for an empty ledger |
| `p_format` | `ocf` or `csv`, case sensitive |

Admin has Equity scope by default. Member, counsel and finance require assigned Equity scope.
Advisor, anonymous Auth users and callers without a current eligible membership are denied.
The RPC checks the caller and grant before locking. It then takes the same company lock as posting,
locks the matching membership against edits or removal, and checks the current scope and head
under those locks at Read Committed. Those locks hold until the transaction ends. The T58 versions
invalidate requests captured before a grant edit, including a scope change that is later reversed.
Reinstatement after removal requires the new membership UUID.

## Receipt and OCF metadata

The JSON receipt contains `company_id`, `actor_id`, `membership_id`, `membership_updated_at`,
`ledger_revision` as text, `format`, `audit_id`, `authorized_at` and `import_manifest`.
For OCF with one posted import, `import_manifest` has that import's `ledger_revision` as text and a
`metadata` object with the original `as_of` civil date, `generated_at` timestamp string and
`comments` when present. Comments retain their order, duplicates and empty arrays. The import's
metadata comes from the exact approved proposal consumed by the posting. The T25 projection
supplies the ledger objects, including the issuer.

- If revision one is the import and is still the head, T31 can pass its metadata directly to the
  [OCF encoder](ocf-packages.md#encoding) to preserve the round trip.
- If the head includes native changes, the metadata still describes the original import. Preserve
  its comments, and supply an explicit civil `as_of` for the combined snapshot and an explicit
  `generated_at` for the new package. The import revision identifies the source of the metadata.
- For native-only or empty ledgers, `import_manifest` is null. Supply explicit manifest dates for
  a native-only OCF package. The encoder requires an issuer and validates the complete file set.
- CSV always receives a null `import_manifest`. Multiple posted imports make the source manifest
  ambiguous and the OCF request fails. The T25 projection remains the source for a scoped CSV.

The audit row records `equity.export.authorized` for the company ledger, with the actor, UTC time,
revision and format. Each successful RPC execution adds one receipt. The entry records
authorization and can exist even if encoding or delivery later fails. The RPC returns the receipt
after inserting the audit row in the same transaction. T31 must use a committed RPC response in
the normal Data API commit mode, verify the receipt against the same T25 snapshot, validate and
encode the response, and recheck the bearer, current grant and revision before releasing bytes.
Treat any change or failed response as a failed download. The database check establishes authority
at the audited point in time and the final check covers changes during subsequent preparation.

| SQLSTATE | Meaning |
| --- | --- |
| `22023` | Invalid arguments or format |
| `42501` | Caller or exact grant unavailable |
| `25000` | Transaction isolation other than Read Committed |
| `P0002` | Requested head or eligible import manifest unavailable |
| `P0001` | Audit storage unavailable |

Return safe errors to users and exclude RPC inputs, receipt metadata, OCF objects and upstream
diagnostics from operational logs. The migration introduces no configuration or dependencies.
It uses the existing PostgreSQL 17 runtime and falls under AGPL-3.0-or-later.
