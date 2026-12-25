import "server-only";

import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { appOrigin } from "../auth/config.ts";

export const assistantResponseHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;

export async function readAssistantPost(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  length: string | null,
  limit: number,
) {
  signal.throwIfAborted();
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });

  const bytes = new Uint8Array(limit);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (size + value.byteLength > bytes.length)
        return { code: "too_large" } as const;
      bytes.set(value, size);
      size += value.byteLength;
    }
    const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
    return decoded.ok && (length === null || size === Number(length))
      ? { input: decoded.value }
      : ({ code: "invalid_request" } as const);
  } catch {
    signal.throwIfAborted();
    return { code: "invalid_request" } as const;
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export function checkAssistantPost(request: Request, limit: number) {
  const origin = appOrigin();
  if (!origin) return { code: "unavailable" } as const;
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (
    request.headers.get("Origin") !== origin.origin ||
    request.headers.get("Host")?.toLowerCase() !== origin.host ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    return { code: "forbidden" } as const;
  }

  if (
    new URL(request.url).search ||
    request.headers.has("Sec-Purpose") ||
    request.headers.has("Purpose") ||
    !request.body
  ) {
    return { code: "invalid_request" } as const;
  }
  if (
    !jsonType.test(request.headers.get("Content-Type") ?? "") ||
    request.headers.has("Content-Encoding")
  ) {
    return { code: "unsupported_format" } as const;
  }
  const length = request.headers.get("Content-Length");
  if (length !== null && !/^\d+$/u.test(length))
    return { code: "invalid_request" } as const;
  if (length !== null && Number(length) > limit)
    return { code: "too_large" } as const;

  return { body: request.body, length } as const;
}
