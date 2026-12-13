# Worker original download

T09 registers `createVaultDownloadHandler(rpc, companyKeys)` as `download` on the private worker
transport. Pass the configured `createVaultServiceRpc()` client and the wrapper from
`loadMasterKey()`. The worker needs a trusted `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
for T07 bearer verification, and the supported `SUPABASE_SERVICE_ROLE_KEY` for T31. It needs
`APP_ENCRYPTION_KEY` as 32 bytes in canonical standard Base64 with padding. Configure the wrapper
for the deployment's master key version. Version 1 is the M0 default. Keep service and master
credentials in the worker environment. [Worker transport](worker-vault.md) · [RPC credential requirements](vault-rpc.md) · [Master key configuration](decisions/0003-company-key-wrapping.md)

The payload has exactly two UUID fields, `documentId` and `versionId`. The worker uses the verified
company and user from T07 with the audited `read_vault_document_version` RPC. The RPC authorizes
the actor again and records `download` for the exact version in the retrieval transaction. Each
successful RPC call records an audit entry even if a later integrity check or cancellation prevents
delivery. `created_by` in the receipt is the historical version creator and can differ from the
current reader. [Storage and audit contract](vault-storage.md)

The worker validates the complete receipt and both envelopes against the stored formats. It checks
the company, document and version against the call and unwraps the company key for the verified
tenant. It opens the original with the `original` cryptographic purpose under those same identifiers,
verifies the plaintext length and SHA-256, and clears its temporary company key buffer. Success
contains only the verified bytes, up to 8 MiB, served by T07 as uncached `application/octet-stream`.
[Document payload encryption](decisions/0008-document-encryption.md)

Malformed payloads or RPC input errors return 400. Revoked actor authority returns 403. A missing
or inaccessible document or version returns 404. An unavailable service, invalid or mismatched
receipt, authentication failure, incorrect length or digest, or cancelled operation returns 503
when the connection can still receive a response. The handler uses T31's 409 mapping if the RPC
reports a conflict. Errors contain no response body or underlying details.

`apps/worker/src/documents/download-receipts.ts` exports `vaultVersionReceiptSchema` for T05 write
receipts and `vaultVersionReadReceiptSchema` for the private T06 read receipt with its digest and
envelopes. `apps/worker/src/documents/download.ts` uses Node.js 24 crypto for SHA-256 and depends
on the in-repository `@opencharter/signing` 0.0.0 package (AGPL-3.0-or-later) and the worker's
existing Zod 4.6.7 (MIT).
