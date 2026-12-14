# Upload a document or version from the browser

Open **Upload document** in a writable vault. Choose a workspace you can write to, select a
folder and enter a title. The active workspace and folder filter supply the initial selections.
In Legal, authorized counsel and admins can mark a new document **Privileged**. Counsel can
reach the Legal vault from **Open vault** on the Legal workspace page.

Open **Upload new version** in a document's version history. The dialog identifies the current
version it will append after and shows the workspace and privilege inherited by the new version.
The vault opens the document's version history once the upload is confirmed. **Stop waiting**
cancels the browser request. The upload may have committed by then, so **Retry upload** resends
the same submission. If the head has changed, **Reload document** reads the latest history
before starting another submission.

## Browser request

Send a same-origin `POST /api/vault/upload` with the signed-in browser's cookies and
`Content-Type: application/json`. The route checks the browser's `Origin` and the request's
`Host` against the public origin in `APP_URL`. A supplied `Sec-Fetch-Site` must be
`same-origin`. Use the bare route URL. The browser supplies the protected headers and cookies.

Use the IDs from the authenticated workspace render as `expectedCompanyId` and
`expectedUserId`. They are preconditions checked against the current verified cookie session.
The worker gets its tenant and actor from that verified session and rechecks them and current
write authority. For appends, the web server also reads the exact predecessor through RLS in
the displayed workspace. The worker inherits the document's scope and privilege and handles
the current-head check and committed retries transactionally.

## Build the submission

Each mode accepts only the following JSON fields.

| Mode | Exact fields |
| --- | --- |
| Create | `mode: "create"`, `expectedCompanyId`, `expectedUserId`, `documentId`, `versionId`, `workspaceScope`, `title`, `folder`, `privileged`, `contentBase64` |
| Append | `mode: "append"`, `expectedCompanyId`, `expectedUserId`, `documentId`, `versionId`, `workspaceScope`, `expectedVersionId`, `contentBase64` |

- For a create, allocate both IDs using `crypto.randomUUID()`. Use a title of 1 to
  255 Unicode code points containing a non-whitespace character. Title whitespace is
  preserved. Use one of `formation`, `equity`, `financings`, `governance`, `contracts`,
  `ip`, `compliance`, `tax`, `audit` or `fundraising` for the folder. Use the selected
  workspace scope and set `privileged` explicitly. Only an authorized admin or counsel
  can create privileged documents in the Legal workspace.
- For an append, use the displayed document ID and workspace scope. Set `expectedVersionId`
  to the head ID displayed when the upload form opened, and generate a different UUID for
  `versionId`. The original workspace scope and privilege are inherited.
- Send 1 to 8,388,608 original bytes as standard RFC 4648 Base64 with canonical padding
  and no whitespace. Keep filenames and browser-provided media types out of the submission.
  The worker inspects and persists or rejects the actual PDF, DOCX or PPTX bytes.

For example, a client can build a request once and reuse its body on retry.

```ts
const maxFileBytes = 8 * 1024 * 1024;
if (file.size < 1 || file.size > maxFileBytes) {
  throw new Error("Choose a file between 1 byte and 8 MiB.");
}

const bytes = new Uint8Array(await file.arrayBuffer());
const byteStrings: string[] = [];
const chunkSize = 32 * 1024;
for (let offset = 0; offset < bytes.length; offset += chunkSize) {
  byteStrings.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
}
const contentBase64 = btoa(byteStrings.join(""));
const body = JSON.stringify({
  mode: "append",
  expectedCompanyId: displayed.companyId,
  expectedUserId: displayed.userId,
  documentId: displayed.documentId,
  versionId: crypto.randomUUID(),
  workspaceScope: displayed.workspaceScope,
  expectedVersionId: displayed.headVersionId,
  contentBase64,
});

function sendUpload(signal: AbortSignal) {
  return fetch("/api/vault/upload", {
    method: "POST",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  });
}
```

## Handle the result

HTTP 200 returns the verified worker receipt with `company_id`, `document_id`,
`document_version_id`, `version_number`, `media_type`, `size_bytes`, `created_at`
and `created_by`. The route uses `Cache-Control: no-store` for all its results.

A failure returns JSON with a single `code` field.

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_request` | The request or file is malformed. |
| 401 | `unauthenticated` | Sign-in is required. |
| 403 | `forbidden` | The request origin, session identity, membership or write scope was denied. |
| 404 | `not_found` | The exact scoped append target is unavailable or unwritable. |
| 408 | `request_timeout` | The upload body did not arrive before its deadline. |
| 409 | `conflict` | The predecessor is stale or the IDs conflict with a different submission. |
| 413 | `too_large` | The request, file or inspection workload exceeded its limit. |
| 415 | `unsupported_format` | The encoding or file format is unsupported. |
| 503 | `unavailable` | The route could not verify a completed upload, including when the worker's success response exceeded its limit. |

On a 503, transport failure or cancellation after sending, retain the original submission
and retry it with the same signed-in user, company, IDs, bytes and metadata. Use a fresh
abort signal for each attempt. An exact committed replay returns the original receipt even
if a later upload advanced the head. After a 409, reload the document before allocating
IDs for a new submission. Keep upload data in form memory and clear it when the submission
finishes or is discarded.

## Deployment

The route reuses `APP_URL`, `VAULT_WORKER_ORIGIN` and the existing web and worker
Supabase configuration. The public proxy must preserve the public `Host` header and avoid
request or credential capture, request compression and response caching for this endpoint.
The route caps both declared and streamed bodies at 12 MiB. It allows 30 seconds to
receive the body, up to 10 seconds for an append's scoped metadata lookup and up to
30 seconds for the verified worker exchange. A disconnected browser cancels pending work,
including while either exchange is verifying the session. An operation may already have
committed by the time cancellation arrives.

The upload uses the workspace versions of Node.js 24 LTS, Next.js 16.4.6 (MIT),
React 19.3.1 (MIT) and Zod 4.6.7 (MIT). There are no new configuration settings or dependencies.
[Private worker upload contract](worker-vault.md)
