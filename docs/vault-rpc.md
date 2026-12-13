# Private worker vault RPC client

The Node worker uses `createVaultServiceRpc` in `apps/worker/src/documents/service-rpc.ts` to call the
scoped vault procedures. The client is available for T09 integration. Vault operations remain
disabled until T09 registers the handlers. [Worker vault transport](worker-vault.md)

## Configuration

Set `NEXT_PUBLIC_SUPABASE_URL` to the deployment's trusted Supabase HTTPS origin or a local
`http://127.0.0.1` origin. An origin can include a port and a root slash. The client rejects other
cleartext hosts, user information, paths, queries and fragments. It verifies TLS certificates and
opens a direct connection without following redirects or using a proxy configured in the Node
environment.

Set `SUPABASE_SERVICE_ROLE_KEY` in the worker environment. This client supports the Supabase legacy
`service_role` JWT with a canonical, unpadded Base64url encoding and HS256 header and signature.
Supabase verifies the credential. `sb_secret_` keys require a separately reviewed authentication
path. Missing or invalid configuration makes client creation return `null`. Keep the key out of
browser code, handler inputs and observability systems. The client sends it only in the
`Authorization` and `apikey` headers of the configured RPC request. Disable header and body capture
in deployment diagnostics and at the Supabase gateway.

## Handler usage

Create the client at worker setup and pass it to the registered handlers. Call it with the verified
T07 identity, the typed procedure and arguments, a required strict Zod result object schema, and the
handler's abort signal. The client adds `p_company_id` and `p_actor_id` from that identity and
rejects those fields in the supplied arguments. The procedures recheck current actor authority in
the database and audit successful sensitive reads in the retrieval transaction.

```ts
const read = await rpc(
  identity,
  {
    procedure: "read_vault_document_version",
    args: {
      p_document_id: documentId,
      p_version_id: versionId,
      p_purpose: "download",
    },
  },
  readResultSchema,
  signal,
);
```

T34 supplies `readResultSchema` as `vaultVersionReadReceiptSchema`. Use `z.strictObject` for each object in
an operation schema, including nested receipts and envelopes. Validate operation payloads before
calling the client, bind returned resources to the requested identifiers, and keep key unwrapping,
authenticated decryption, and digest verification within the handler. [Vault storage](vault-storage.md)

The client supports `ensure_vault_company_key`, `create_vault_document`,
`append_vault_document_version` and `read_vault_document_version`. Each sends a single uncached JSON
POST to a fixed `/rest/v1/rpc/` procedure path. Requests and successful responses each have a
12 MiB encoded byte limit, which accommodates an 8 MiB original after Base64url encoding and JSON
metadata. Error bodies have a 64 KiB limit. The client requires UTF-8 JSON with an absent or
`identity` content encoding and bounds both fixed-length and chunked responses.
Each call has a 10-second deadline and stops on caller cancellation. The client closes any pending
upload when the call settles. Cancellation cannot determine whether a database transaction already
committed. Handlers control retries.

| Failure | Handler status | Meaning |
| --- | --- | --- |
| `inaccessible` | 404 | The procedure hides missing and inaccessible resources behind `P0002`. |
| `denied` | 403 | The authenticated procedure denied actor authority with `42501`. |
| `conflict` | 409 | The procedure reported a write conflict with `23505`. |
| `malformed` | 400 | The call was invalid or too large, or the procedure reported `22023`. |
| `unavailable` | 503 | Configuration or transport failed, the call was cancelled, or the response was unrecognized or invalid. |

Failures contain only the local error category. Retry writes through the handler's documented
idempotency contract with the same validated identifiers and logical inputs. Retried content reads
that succeed record a new audit entry.

## Extensions

`edit_vault_document_metadata` is allowlisted with exactly `p_document_id`,
`p_expected_version_id`, `p_expected_metadata_revision`, `p_title`, `p_folder` and `p_tags`.
The client adds `p_company_id` and `p_actor_id` from the verified identity as for the other calls.
T35 validates the metadata receipt and uses the existing failure mapping. A serialization failure
(`40001`) maps to unavailable. T09 registers the handler. [Vault metadata edits](vault-catalog.md)

The worker uses a separate company-bound client for extraction jobs. The synchronous vault allowlist
and request limits apply to all user operations. [Worker extraction RPC contract](extraction-jobs.md#worker-client-for-t12)

T53 extends the user allowlist for four extraction review and search reads and the term decision
write. Use the scoped review adapter for the request-specific receipt checks.
[Worker review client](extraction-reads.md#worker-client-for-t14-and-t15)
