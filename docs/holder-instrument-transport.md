# Private holder instrument transport

T39 calls the registered worker listener with `POST /holder/instruments` to
discover instrument references and `POST /holder/instruments/confirm` to confirm
one exact reference. Use the signed-in user's original Supabase bearer and the
[T107 framing rules](holder-transport.md). Build the request from the
authenticated server context. Both operations require `company_id`, `actor_id`,
`membership_id` and `membership_updated_at`. Use lowercase UUIDs and preserve
the database grant timestamp exactly, including its canonical UTC offset and
fractional seconds. Confirmation also requires a `reference` object with
`issuance_row_id`, `security_id`, `document_id` and `document_version_id` exactly as
returned by discovery. The worker derives the mapping and stakeholder from the
caller's current self-mapping.

The worker verifies the bearer with Supabase Auth and checks the exact company
grant and T81 self-mapping through the T99 authorization path. It calls the
[T108 RPC](holder-instruments.md#call-from-the-trusted-worker) with the binding
and the minimal verified caller claims. The RPC applies the independent vault
visibility rules and commits its audit in the same transaction. The worker
requests normal commit mode and rejects reported rollback, conflicting
transaction preferences and invalid receipts. After validating the receipt it
rechecks the live bearer, exact grant and exact self-mapping before returning.

HTTP 200 contains `company_id`, `recipient_id`, `membership_id`,
`membership_updated_at`, `mapping_id`, `stakeholder_id` and `references`. Each
entry has the four reference fields above. Discovery returns references in
posting and issuance order. A holder with positions and no independently
authorized instruments receives an empty list. Confirmation requires one entry
with the same issuance, security, document and version. Keep these identifiers
and the binding on the server. A successful check authorizes an opaque
reference as of the T108 transaction. The M1 vault path authorizes the actual
download separately.

## T39 delivery sequence

1. Resolve the current session, selected company, exact grant and T81
   self-mapping on the server. For discovery, compare the entire returned
   binding to that context and recheck it before showing eligible links. Bind
   each link or server selection to the exact reference and binding that
   produced it.
2. For a download, resolve that choice to its original reference. Check the
   same bearer, company, grant UUID and UTC version, mapping UUID and
   stakeholder UUID. Confirm the exact tuple with the worker and compare the
   entire receipt to the current and original context.
3. Retrieve the exact `documentId` and `versionId` with the same user's session
   through the [M1 audited vault download](vault-download.md). Keep the bytes
   in server memory until authorization is rechecked.
4. Immediately after the authorized M1 retrieval and before delivering any
   bytes, repeat the session and binding checks and confirm the same tuple
   again. Release bytes only while the request is active and all checks and
   the M1 audit succeeded. Discard bytes on a denial, mismatch, incomplete
   response, timeout or cancellation. Authority can change after the final
   transaction ends.

## Limits and deployment

Discovery accepts at most 1,024 request bytes. Confirmation accepts at most
394,240 bytes for both request and response, including room for JSON escapes.
The shared Equity scalar decoder bounds discovery responses at 10,616,832 bytes
and security IDs at 16,384 UTF-16 code units. The worker accepts up to 5,000
references and rejects reused issuance or security IDs. Distinct issuances can
reference the same document version. The worker aborts upstream work on a
disconnect. The T107 25-second request budget and T99 ten-second authorization
budget both apply. Use a complete, uncached JSON response. Failures have empty
bodies and use the [T107 status contract](holder-transport.md#response),
including 503 for unavailable selections or unconfirmed audits.

Use the existing server-only `VAULT_WORKER_ORIGIN`, T107 loopback listener or
private TLS deployment, and the existing worker environment settings
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY`. Keep the service credential on the worker. Apply
the [T99 prerequisites](holder-replay-reader.md#configuration-and-limits) and
T108 migration before enabling the integration. Use the existing Node.js 24,
Zod 4.6.7 (MIT) and repository code (AGPL-3.0-or-later).
