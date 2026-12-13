# Vault client for the web server

Use `apps/web/lib/vault` from a server action or a Node.js route handler. The module obtains the
session from request cookies and verifies the exact access token with Supabase Auth. It discovers the
user's default company and checks their current membership using that bearer. The worker verifies
the bearer and applies operation-specific authorization independently. Vault authorization reads use
`no-store` and the web app disables the development HMR fetch cache. The web client checks the
verified token's expiry after the membership lookup and again immediately before dispatch.

```ts
import { z } from "zod";
import { vaultDownload, vaultJson } from "../lib/vault";

// Illustrative shapes. Use the actual worker handler's contract in each action.
const searchInput = z.strictObject({ query: z.string().trim().min(1).max(250) });
const searchOutput = z.strictObject({ matches: z.array(z.uuid()) });
const downloadInput = z.strictObject({ versionId: z.uuid() });

const result = await vaultJson("search", input, searchInput, searchOutput);
const fileBytes = await vaultDownload(downloadRequest, downloadInput);
```

Choose the operation and schemas in trusted server code. Use strict schemas for nested objects,
explicit field limits and the shape expected by the worker. `vaultJson` returns the validated
response type and supports `upload`, `editMetadata`, `review`, `decide` and `search` when the worker
enables their handlers. For uploads, bound the original bytes to 8 MiB and encode them as canonical
Base64 in the operation payload. `vaultDownload` returns the verified binary response as a
`Uint8Array`. A download route supplies its own safe attachment name, binary media type and
`Cache-Control: no-store` header.

Both functions reject with `VaultError` on failure. Its `code` identifies the local validation,
access, transport or worker error and its `message` is fixed. Worker error bodies and raw transport
diagnostics are discarded. Use the code when deciding how to respond to an action or route request.

Set the server-only `VAULT_WORKER_ORIGIN` to the worker's origin. For local operation use the
literal `http://127.0.0.1` with the listener's port. For cross-host operation configure an explicit
HTTPS origin routed to a trusted private TLS proxy. Private routing and disabling request and
credential logging are deployment responsibilities. An absent or invalid origin disables calls.

The client sends only `POST /vault` with the verified bearer and a UTF-8 JSON envelope. It uses Node's
HTTP and HTTPS transport so Next.js response caching stays out of the request path. It rejects
redirects and compressed or cacheable success responses. Its deadline is 30 seconds. The encoded
request and streamed JSON response each have a 12 MiB limit. Streamed downloads have an 8 MiB limit.
The client closes rejected transfers. See [decision 0009](decisions/0009-vault-transport.md) for the
worker contract.
