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
or invalid configuration disables vault dispatch while liveness continues to work. Keep
`SUPABASE_SERVICE_ROLE_KEY` and `APP_ENCRYPTION_KEY` in the worker environment for services that
need them. The transport uses the public client key and the caller's bearer. The optional
`OPENCHARTER_CONVERTER_LIBREOFFICE` installation path is a worker setting for asynchronous conversion.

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

Register each operation with `defineVaultHandler` and its own Zod object schema. Pass these by
operation name in `createHealthServer`'s `handlers` option. The handler gets a validated payload,
the verified company and user IDs, the verified access token, and an abort signal.
Use the verified identity for database authority checks and honor cancellation. Upload handlers must
accept original bytes as canonical Base64 and cap the decoded file at 8 MiB. Slow conversion runs as
an asynchronous job. The bootstrap leaves operations unavailable until handlers are registered.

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

The worker uses Node.js 24 LTS and Zod 4.6.7 (MIT), matching the workspace pin. Supabase Auth and
PostgREST calls use Node's Fetch API with redirects disabled. See [decision 0009](decisions/0009-vault-transport.md).
