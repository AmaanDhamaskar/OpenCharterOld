import "server-only";

import { workspaceScopeSchema } from "@opencharter/core";
import { z } from "zod";
import { vaultFolderSchema, vaultIdSchema } from "./browse-inputs";

export const uploadFileLimit = 8 * 1024 * 1024;
const bodyLimit = 12 * 1024 * 1024;
const bodyDeadlineMs = 30_000;
const jsonType =
  /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/iu;

const fileFields = {
  documentId: vaultIdSchema,
  versionId: vaultIdSchema,
  contentBase64: z.string(),
};
export const createUploadPayload = z.strictObject({
  ...fileFields,
  mode: z.literal("create"),
  title: z
    .string()
    .min(1)
    .max(510, { abort: true })
    .refine(
      (value) =>
        [...value].length <= 255 &&
        !value.includes("\0") &&
        !/[\uD800-\uDFFF]/u.test(value) &&
        /[^ \t\n\r\v\f]/u.test(value),
    ),
  folder: vaultFolderSchema,
  workspaceScope: workspaceScopeSchema,
  privileged: z.boolean(),
});
export const appendUploadPayload = z.strictObject({
  ...fileFields,
  mode: z.literal("append"),
  expectedVersionId: vaultIdSchema,
});
const identityPreconditions = {
  expectedCompanyId: vaultIdSchema,
  expectedUserId: vaultIdSchema,
};
const uploadInput = z.discriminatedUnion("mode", [
  createUploadPayload
    .extend(identityPreconditions)
    .refine(
      ({ workspaceScope, privileged }) =>
        !privileged || workspaceScope === "legal",
    ),
  appendUploadPayload
    .extend({ ...identityPreconditions, workspaceScope: workspaceScopeSchema })
    .refine(
      ({ expectedVersionId, versionId }) => expectedVersionId !== versionId,
    ),
]);

type UploadInput =
  | { ok: true; input: z.output<typeof uploadInput>; byteLength: number }
  | {
      ok: false;
      code:
        | "invalid_request"
        | "request_timeout"
        | "too_large"
        | "unsupported_format";
    };

function validateInput(encoded: Uint8Array): UploadInput {
  const json: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(encoded),
  );
  const parsed = uploadInput.safeParse(json);
  if (!parsed.success) return { ok: false, code: "invalid_request" };

  const { contentBase64 } = parsed.data;
  if (contentBase64.length > 4 * Math.ceil(uploadFileLimit / 3))
    return { ok: false, code: "too_large" };
  const original = Buffer.from(contentBase64, "base64");
  try {
    if (original.byteLength > uploadFileLimit)
      return { ok: false, code: "too_large" };
    if (!original.byteLength || original.toString("base64") !== contentBase64)
      return { ok: false, code: "invalid_request" };
    return { ok: true, input: parsed.data, byteLength: original.byteLength };
  } finally {
    original.fill(0);
  }
}

export async function readUploadInput(request: Request): Promise<UploadInput> {
  const encoding = request.headers.get("Content-Encoding")?.toLowerCase();
  const transferEncoding = request.headers
    .get("Transfer-Encoding")
    ?.toLowerCase();
  if (
    !jsonType.test(request.headers.get("Content-Type") ?? "") ||
    (encoding !== undefined && encoding !== "identity") ||
    (transferEncoding !== undefined && transferEncoding !== "chunked")
  )
    return { ok: false, code: "unsupported_format" };

  const length = request.headers.get("Content-Length");
  if (
    length !== null &&
    (!/^[0-9]+$/u.test(length) || transferEncoding !== undefined)
  )
    return { ok: false, code: "invalid_request" };
  const declared = length === null ? undefined : Number(length);
  if (declared !== undefined && declared > bodyLimit)
    return { ok: false, code: "too_large" };
  if (!request.body || request.signal.aborted)
    return { ok: false, code: "invalid_request" };

  const reader = request.body.getReader();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), bodyDeadlineMs);
  const signal = AbortSignal.any([request.signal, deadline.signal]);
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });

  let buffer = new Uint8Array(Math.min(64 * 1024, declared ?? bodyLimit));
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      const nextSize = size + value.byteLength;
      if (nextSize > bodyLimit) return { ok: false, code: "too_large" };
      if (declared !== undefined && nextSize > declared)
        return { ok: false, code: "invalid_request" };
      if (nextSize > buffer.byteLength) {
        const larger = new Uint8Array(
          Math.min(bodyLimit, Math.max(nextSize, buffer.byteLength * 2)),
        );
        larger.set(buffer);
        buffer = larger;
      }
      buffer.set(value, size);
      size = nextSize;
    }
    if (declared !== undefined && declared !== size)
      return { ok: false, code: "invalid_request" };
    return validateInput(buffer.subarray(0, size));
  } catch {
    return {
      ok: false,
      code: deadline.signal.aborted ? "request_timeout" : "invalid_request",
    };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}
