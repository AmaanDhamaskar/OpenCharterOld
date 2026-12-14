# Private worker vault transport

Run `pnpm --filter @opencharter/worker start` to start the worker. It binds exclusively to
`127.0.0.1`. `WORKER_HEALTH_PORT` accepts an integer from 1 to 65535 and defaults to `3001`.
`GET /health` returns `{"status":"ok"}` as uncached JSON, and `HEAD /health` returns the same status
and headers with an empty body. Liveness is independent of Supabase.

## Deployment

On one host, set the web server's `VAULT_WORKER_ORIGIN` to `http://127.0.0.1:3001` or to the
configured loopback port. For separate hosts, run a TLS reverse proxy that can reach the worker's
loopback listener. Give the web server an explicit `https://` origin on a trusted private network.
Restrict TLS proxy ingress to the web host through an authenticated private network or service mesh.
Keep the proxy's upstream on loopback and disable request logging, header and body capture, caching,
compression and retries at the proxy. Pass through the caller's `Authorization` header and preserve
the worker's response status and content type.
Allow at most 12 MiB of request body bytes. The origin takes an optional port and root slash.
Put `VAULT_WORKER_ORIGIN` in the web server environment or `apps/web/.env.local` for development.

Give the worker `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in its runtime
environment or repository-root `.env.local`. Use the configured Supabase HTTPS origin or a local
`http://127.0.0.1` origin with the local Supabase port. Use a public anon or publishable key. Missing
or invalid configuration disables vault dispatch while liveness continues to work. Set
`SUPABASE_SERVICE_ROLE_KEY` to a legacy service-role JWT for upload, download and metadata edits.
Upload and download also require the worker's `APP_ENCRYPTION_KEY` with 32 bytes encoded as
canonical Base64. A missing or invalid key leaves metadata edits available with valid Supabase
configuration. The transport uses the public client key and the caller's bearer. The optional
`OPENCHARTER_CONVERTER_LIBREOFFICE` installation path enables asynchronous conversion of Office
documents. Leave it blank as in `.env.example` for upload inspection and PDF text extraction
without an Office installation.
[Private RPC configuration](vault-rpc.md)

Search uses the same worker `SUPABASE_SERVICE_ROLE_KEY` and `APP_ENCRYPTION_KEY` to
authorize and audit text reads and decrypt eligible derivatives. The web server uses
the caller's verified session for search and for its RLS metadata lookup.
[Vault search contract](vault-search.md)

## Start extraction for one company

Set `WORKER_EXTRACTION_COMPANY_ID` in the worker environment to the UUID of the company in the
configured Supabase project. The worker normalizes UUID letters to lowercase. Leave the variable
unset or empty to keep polling off. The worker reads it at startup and accepts the company only
from its environment.

For extraction, also set `NEXT_PUBLIC_SUPABASE_URL`, a legacy `service_role` JWT in
`SUPABASE_SERVICE_ROLE_KEY`, and the 32-byte canonical Base64 `APP_ENCRYPTION_KEY`. Supply the
same master key used for the company's uploads. Keep the service and master keys in the worker
environment only. Run `pnpm --filter @opencharter/worker start` on a host with the
[conversion runtime](document-conversion.md). Set `OPENCHARTER_CONVERTER_LIBREOFFICE` for Office
conversion. Startup validates the configuration format, and Supabase authenticates the credential
on RPC calls. Invalid settings for enabled extraction stop the process with a fixed diagnostic.

One extraction loop starts after the listener binds. The loop processes one claim at a time and
uses the offline term extractor. `SIGINT` and `SIGTERM` stop new claims, cancel pending RPCs and
conversion, and let active work release its resources. A restarted worker can reclaim an
unfinished job when its lease expires. [Polling limits and recovery](extraction-polling.md)

For T66, pass `WORKER_EXTRACTION_COMPANY_ID` only to the opted-in worker subprocess, using the
fictional company's UUID from the disposable Supabase project. Supply that project's synthetic
settings and the test master key through the isolated worker environment. The health smoke
launcher and the ordinary [disposable vault worker](vault-browser-testing.md) omit the extraction
setting and ignore deployment environment files. Startup uses the existing Node.js 24 runtime,
Zod 4.6.7 (MIT) in the RPC client, and the workspace signing package (AGPL-3.0-or-later).

## Request and response contract

Send `POST /vault` with `Authorization: Bearer <access token>` and `Content-Type: application/json`.
An explicit `charset=utf-8` is accepted. Send strict UTF-8 JSON with exactly `companyId` and `userId`
as UUID strings, `operation` as one of `upload`, `download`, `editMetadata`, `review`, `decide` or
`search`, and `payload` as an object. Use the bare route and omit cookies, request compression,
trailers and redirects. The 12 MiB encoded body limit applies to both fixed-length and chunked requests.

The worker verifies the bearer with Supabase Auth. It then queries the current membership under the
same bearer and scopes the query to both the explicit company and the verified user. Both returned
identities must match. The 25-second worker deadline covers receiving the request body, upstream
checks, running the handler, and flushing the response to the socket. If time expires before the
response starts, the worker attempts an empty 503. It closes the connection if a response write
remains pending. The web client's 30-second deadline includes receiving the response body.

Register each operation with `defineVaultHandler` and its own strict Zod payload schema. Pass these by
operation name in `createHealthServer`'s `handlers` option. The handler gets a validated payload,
the verified company and user IDs, the verified access token, and an abort signal.
Use the verified identity for database authority checks and honor cancellation. Upload handlers must
accept original bytes as canonical Base64 and cap the decoded file at 8 MiB. Slow conversion runs as
an asynchronous job. The bootstrap registers upload, download and metadata edits when their
configuration is available.

Success returns 200, `Cache-Control: no-store` and `application/json` for an object of up to 12 MiB
encoded, or `application/octet-stream` for a download of up to 8 MiB. Keep results within those limits
when reading records and assembling responses. The worker chooses the response kind from the
operation. Vault route errors have an empty body and `Cache-Control: no-store`.

| Status | Meaning |
| --- | --- |
| 400 | Malformed request or invalid operation payload |
| 401 | Missing, invalid or expired bearer |
| 403 | Mismatched identity or denied membership or scope |
| 404 | Unavailable or inaccessible resource |
| 405 | Unsupported HTTP method, with `Allow: POST` for the vault route |
| 409 | Operation conflict |
| 413 | Request, file or response exceeds its limit |
| 415 | Unsupported encoding or media format |
| 503 | Unavailable operation or service, invalid upstream response, or deadline exceeded |

## Upload contract for the web route

Use operation `upload` from the private web server. Send one of these two strict payloads.

| Mode | Exact payload fields |
| --- | --- |
| Create | `mode: "create"`, `documentId`, `versionId`, `title`, `folder`, `workspaceScope`, `privileged`, `contentBase64` |
| Append | `mode: "append"`, `documentId`, `versionId`, `expectedVersionId`, `contentBase64` |

Allocate the UUIDs once per logical submission. For a create, allocate both `documentId` and
`versionId`. For an append, use the displayed document ID and head UUID as `expectedVersionId`
and allocate a new `versionId`. UUID letters are case-insensitive on input. Creation requires a
title with a non-whitespace character and at most 255 Unicode code points. The worker preserves
the submitted title. Use a folder and workspace scope from the vault taxonomy. `privileged` is
an explicit boolean and can be true only in `legal`. Appends inherit immutable workspace scope
and privilege from the document. The worker reads them and the exact predecessor's ordinal under
the verified caller's bearer. The key RPC checks write access for that scope before the worker
returns a predecessor conflict. The append RPC rechecks authority and compares the head under
lock. [Vault storage](vault-storage.md)

Send the original bytes as standard RFC 4648 Base64 with canonical padding and no whitespace.
The decoded file must contain 1 to 8,388,608 bytes. Supply only the listed fields. The worker
inspects the bytes for the supported PDF, DOCX and PPTX formats, then computes the MIME type,
byte count and SHA-256 digest from the original. It seals those bytes using the stored company
key and the exact company, document and version IDs. Invalid encodings or structurally invalid
files return 400. Unsupported or unsafe formats return 415. File size and inspection limits
return 413. A disconnect or deadline during inspection stops the sandbox. The worker clears
the decoded upload and skips key initialization and version writes. [Document inspection](document-conversion.md)

The 200 JSON response has exactly `company_id`, `document_id`, `document_version_id`,
`version_number`, `media_type`, `size_bytes`, `created_at` and `created_by`. UUIDs are lowercase
and `created_at` is a UTC timestamp with seconds and up to six fractional digits. The version
number is 1 for a create and the predecessor's number plus 1 for an append. The worker verifies
the tenant, actor, document, version, ordinal, media type and size before returning the receipt.

Retry an uncertain outcome with the same authenticated actor, IDs, original bytes and logical
metadata, including the original `expectedVersionId` for an append. A committed retry returns
the original receipt even if the head subsequently changes. A stale predecessor on a new write
or reuse of IDs with a changed request returns 409. A missing or non-writable append target
returns 404. Reload before starting a new submission after a conflict.

The worker uses Node.js 24 LTS and Zod 4.6.7 (MIT), matching the workspace pin. Supabase Auth and
user-scoped PostgREST calls use Node's Fetch API with redirects disabled. Upload reuses the
workspace signing package (AGPL-3.0-or-later). It adds no dependencies.
[Transport decision](decisions/0009-vault-transport.md)
