import "server-only";

import { z } from "zod";
import { appOrigin } from "../../../../lib/auth/config";
import { VaultError, vaultJson } from "../../../../lib/vault";
import { vaultVersionNumberSchema } from "../../../../lib/vault/browse-inputs";
import { getVaultVersion } from "../../../../lib/vault/listing";
import {
  appendUploadPayload,
  createUploadPayload,
  readUploadInput,
  uploadFileLimit,
} from "../../../../lib/vault/upload-input";

export const runtime = "nodejs";

const receiptId = z.guid().refine((value) => value === value.toLowerCase());
const receiptSchema = z.strictObject({
  company_id: receiptId,
  document_id: receiptId,
  document_version_id: receiptId,
  version_number: vaultVersionNumberSchema,
  media_type: z.enum([
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ]),
  size_bytes: z.int().min(1).max(uploadFileLimit),
  created_at: z.iso
    .datetime({ offset: true })
    .refine(
      (value) =>
        !value.startsWith("0000-") &&
        /T\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(value),
    ),
  created_by: receiptId,
});

const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
const statuses = {
  invalid_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  request_timeout: 408,
  conflict: 409,
  too_large: 413,
  unsupported_format: 415,
  unavailable: 503,
} as const;

function failure(code: keyof typeof statuses) {
  return Response.json({ code }, { status: statuses[code], headers });
}

function rejectRequest(request: Request, code: keyof typeof statuses) {
  void request.body?.cancel().catch(() => {});
  return failure(code);
}

export async function POST(request: Request) {
  const origin = appOrigin();
  if (!origin) return rejectRequest(request, "unavailable");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  // Use the configured public authority. Next can construct request.url from its listener.
  if (
    request.headers.get("Origin") !== origin.origin ||
    request.headers.get("Host")?.toLowerCase() !== origin.host ||
    (fetchSite !== null && fetchSite !== "same-origin")
  )
    return rejectRequest(request, "forbidden");
  if (new URL(request.url).search)
    return rejectRequest(request, "invalid_request");

  const parsed = await readUploadInput(request);
  if (!parsed.ok) return rejectRequest(request, parsed.code);

  const { expectedCompanyId, expectedUserId, ...input } = parsed.input;
  const controls = {
    expectedCompanyId,
    expectedUserId,
    signal: request.signal,
  };
  try {
    let versionNumber = 1;
    let receipt;
    if (input.mode === "create") {
      receipt = await vaultJson(
        "upload",
        input,
        createUploadPayload,
        receiptSchema,
        controls,
      );
    } else {
      const { workspaceScope, ...payload } = input;
      // Read the displayed predecessor by ID. Only the worker's write RPC compares it
      // with the current head, so a replay can succeed after later versions are saved.
      const selected = await getVaultVersion(
        {
          expectedCompanyId,
          workspaceScope,
          documentId: payload.documentId,
          versionId: payload.expectedVersionId,
        },
        controls,
      );
      if (!selected) return failure("not_found");
      versionNumber = selected.version.version_number + 1;
      receipt = await vaultJson(
        "upload",
        payload,
        appendUploadPayload,
        receiptSchema,
        controls,
      );
    }
    request.signal.throwIfAborted();
    if (
      receipt.company_id !== expectedCompanyId ||
      receipt.created_by !== expectedUserId ||
      receipt.document_id !== input.documentId ||
      receipt.document_version_id !== input.versionId ||
      receipt.version_number !== versionNumber ||
      receipt.size_bytes !== parsed.byteLength
    )
      return failure("unavailable");

    return Response.json(receipt, { headers });
  } catch (error) {
    if (request.signal.aborted) return failure("invalid_request");
    if (error instanceof VaultError) {
      switch (error.code) {
        case "invalid_request":
        case "unauthenticated":
        case "forbidden":
        case "not_found":
        case "conflict":
        case "too_large":
        case "unsupported_format":
          return failure(error.code);
      }
    }
    return failure("unavailable");
  }
}
