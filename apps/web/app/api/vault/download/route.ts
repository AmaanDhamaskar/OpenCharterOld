import "server-only";

import { workspaceScopeSchema } from "@opencharter/core";
import { z } from "zod";
import { appOrigin } from "../../../../lib/auth/config";
import { VaultError, vaultDownload } from "../../../../lib/vault";
import { getVaultVersion } from "../../../../lib/vault/listing";

export const runtime = "nodejs";

const formLimit = 1024;
const formDeadlineMs = 5000;
const formType =
  /^application\/x-www-form-urlencoded(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/iu;
const id = z.guid().toLowerCase();
const workerPayload = z.strictObject({ documentId: id, versionId: id });
const downloadForm = workerPayload.extend({
  workspaceScope: workspaceScopeSchema,
});

const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
const messages = {
  400: "The download request is invalid.",
  401: "Sign in to download the file.",
  403: "The download request was denied.",
  404: "The file is unavailable.",
  408: "The download request timed out.",
  413: "The download request is too large.",
  415: "The download request format is unsupported.",
  503: "The download is unavailable.",
} as const;

function failure(status: keyof typeof messages) {
  return new Response(messages[status], {
    status,
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
}

function discardBody(request: Request) {
  void request.body?.cancel().catch(() => {});
}

type FormResult =
  | { status: 200; data: z.output<typeof downloadForm> }
  | { status: 400 | 408 | 413 | 415 };

async function readDownloadForm(request: Request): Promise<FormResult> {
  const encoding = request.headers.get("Content-Encoding")?.toLowerCase();
  if (
    !formType.test(request.headers.get("Content-Type") ?? "") ||
    (encoding !== undefined && encoding !== "identity")
  ) {
    return { status: 415 };
  }

  const length = request.headers.get("Content-Length");
  if (length !== null && !/^\d+$/u.test(length)) return { status: 400 };
  const declaredSize = length === null ? undefined : Number(length);
  if (declaredSize !== undefined && declaredSize > formLimit)
    return { status: 413 };
  if (!request.body || request.signal.aborted) return { status: 400 };

  const reader = request.body.getReader();
  const buffer = new Uint8Array(formLimit);
  let size = 0;
  let timedOut = false;
  const cancel = () => void reader.cancel().catch(() => {});
  const timer = setTimeout(() => {
    timedOut = true;
    cancel();
  }, formDeadlineMs);
  request.signal.addEventListener("abort", cancel, { once: true });

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (timedOut) return { status: 408 };
      if (request.signal.aborted) return { status: 400 };
      if (done) break;
      if (size + value.byteLength > formLimit) return { status: 413 };
      buffer.set(value, size);
      size += value.byteLength;
    }
    if (declaredSize !== undefined && declaredSize !== size)
      return { status: 400 };

    const encoded = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(buffer.subarray(0, size));
    const params = new URLSearchParams(encoded);
    if (params.size !== 3) return { status: 400 };
    const form = downloadForm.safeParse(Object.fromEntries(params));
    return form.success ? { status: 200, data: form.data } : { status: 400 };
  } catch {
    return { status: 400 };
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  const origin = appOrigin();
  if (!origin) {
    discardBody(request);
    return failure(503);
  }
  // Next can construct request.url from its internal listener. Check the public
  // authority against configuration and require the browser's serialized origin.
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (
    request.headers.get("Origin") !== origin.origin ||
    request.headers.get("Host")?.toLowerCase() !== origin.host ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    discardBody(request);
    return failure(403);
  }
  if (new URL(request.url).search) {
    discardBody(request);
    return failure(400);
  }
  const form = await readDownloadForm(request);
  if (form.status !== 200) {
    discardBody(request);
    return failure(form.status);
  }

  const { documentId, versionId, workspaceScope } = form.data;
  try {
    const selected = await getVaultVersion({
      documentId,
      versionId,
      workspaceScope,
    });
    if (!selected) return failure(404);
    const { document, version } = selected;
    if (
      document.id !== documentId ||
      document.workspace_scope !== workspaceScope ||
      version.id !== versionId ||
      version.document_id !== documentId ||
      version.company_id !== document.company_id
    ) {
      return failure(503);
    }
    if (request.signal.aborted) return failure(400);

    // T28 invokes the audited worker path. The worker verifies byte integrity
    // against the exact immutable version before returning its binary response.
    const bytes = await vaultDownload({ documentId, versionId }, workerPayload);
    if (bytes.byteLength !== version.size_bytes) return failure(503);

    return new Response(bytes, {
      headers: {
        ...headers,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `attachment; filename="document-${versionId}.bin"`,
      },
    });
  } catch (error) {
    if (error instanceof VaultError) {
      if (error.code === "unauthenticated") return failure(401);
      if (error.code === "forbidden" || error.code === "not_found")
        return failure(404);
    }
    return failure(503);
  }
}
