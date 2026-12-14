# Web vault edits and original downloads

## Save metadata from a server action

Read the selected document with `getVaultDocument` or `listVaultVersions` in the requested
workspace. Keep the following target in the server action's captured state from the render
that opened the editor. The editable form supplies only the replacement fields. Do not use
hidden inputs or client action arguments to set the target, or replace the displayed head or
revision with a new read during submission. [Scoped metadata readers](vault-listing.md)

```ts
import {
  editVaultMetadata,
  type EditVaultMetadataTarget,
} from "../lib/vault/catalog-edit";

const displayed: EditVaultMetadataTarget = {
  companyId: document.company_id,
  documentId: document.id,
  workspaceScope: document.workspace_scope,
  expectedVersionId: document.head.id,
  expectedMetadataRevision: document.metadata_revision,
};

async function saveMetadata(fields: unknown) {
  "use server";
  return editVaultMetadata(displayed, fields);
}
```

The helper accepts exactly `title`, `folder` and `tags`. Use a complete list of replacement tags
and pass an empty array to clear them. Title whitespace is preserved. Tag input follows T35,
including its submitted and normalized length limits and duplicate checks. The helper checks
live RLS visibility and the captured tenant, workspace, head and revision. It sends the exact
T35 `editMetadata` payload with canonical tags. The worker rechecks current write authority
and applies the head and revision checks in the write transaction. The helper checks the
receipt against the submitted fields and the scoped snapshot. [Worker edit contract](vault-catalog.md)

| Result | Handling in the vault editor |
| --- | --- |
| `{ ok: true, metadataRevision }` | Refresh the scoped view after a save. A canonical no-op retains the captured revision. |
| `{ ok: false, code: "invalid_request" }` | Show validation feedback and let the user correct the form. |
| `{ ok: false, code: "unauthenticated" }` | Ask the user to sign in. |
| `{ ok: false, code: "not_found" }` | Show one message for an unavailable or inaccessible document. |
| `{ ok: false, code: "conflict" }` | Reload the scoped view and have the user confirm any edits against the current version and revision. |
| `{ ok: false, code: "unavailable" }` | Show a generic failure. Reload the scoped view before saving again because a failed response may follow a committed edit. |

The document's version history opens the editor. Enter one tag per line and clear the field to
remove all tags. The refreshed document shows the saved folder and canonical tags. For a conflict
or an unconfirmed save, use **Reload document** to check the current state before starting a new
edit.

## Download the original file

Render a standard HTML form with the selected version and its parent document. Use the workspace
scope from the browse route. The POST body has exactly one value each for `workspaceScope`,
`documentId` and `versionId`. Pass UUIDs, and preserve the version ID when the user selects a
historical version. [Scoped metadata readers](vault-listing.md)

```html
<form method="post" action="/api/vault/download">
  <input type="hidden" name="workspaceScope" value="legal" />
  <input type="hidden" name="documentId" value="cccccccc-0000-4000-8000-000000000003" />
  <input type="hidden" name="versionId" value="dddddddd-0000-4000-8000-000000000004" />
  <button type="submit">Download original</button>
</form>
```

The route accepts UTF-8 `application/x-www-form-urlencoded` with a 1,024-byte body limit and a
five-second deadline to read the form. It rejects query parameters. The browser's `Origin` must
exactly match the origin configured in `APP_URL`. Preserve the public `Host` header, including
the port when applicable, on any reverse proxy. The route checks this authority against
`APP_URL` and requires `Sec-Fetch-Site: same-origin` when the header is present.

The route reads the exact version under the caller's live RLS session and asks the worker to
download that document and version. The worker authorizes again, audits the read and verifies
the original's identity and integrity. The route checks the response length against the
selected version before serving the bytes. The response uses `Content-Type: application/octet-stream`,
`X-Content-Type-Options: nosniff`, `Cache-Control: no-store` and the attachment name
`document-<versionId>.bin`. [Audited worker download](vault-download.md)

Failures are uncached plain text with fixed messages. Malformed requests return 400. A missing
session returns 401. An origin mismatch returns 403. Missing and inaccessible files share a 404.
A stalled body, oversized body and unsupported media format return 408, 413 and 415. Service and
response validation failures return 503.

The vault UI uses this form on the selected version page, including historical versions. The
metadata editor and download button use existing configuration, APIs and dependencies.

The helper and route run on the web server and use the existing `APP_URL`, Supabase public Auth
and Data API configuration, and `VAULT_WORKER_ORIGIN`. They use the existing Node.js 24 LTS,
Next.js 16.4.6 (MIT), Zod 4.6.7 (MIT) and in-repository `@opencharter/core` 0.0.0
(AGPL-3.0-or-later). Disposable worker-backed Playwright tests exercise the metadata editor
and compare the current and historical original bytes in memory. [Vault client configuration](vault-client.md)
