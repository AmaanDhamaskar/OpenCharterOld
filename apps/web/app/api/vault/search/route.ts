import "server-only";

import { vaultSearchRequestSchema } from "@opencharter/core";
import { z } from "zod";
import { appOrigin } from "../../../../lib/auth/config";
import { getVaultSession } from "../../../../lib/auth/session";
import { VaultError } from "../../../../lib/vault";
import { searchVault } from "../../../../lib/vault/search";

export const runtime = "nodejs";

const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
const formSchema = vaultSearchRequestSchema.extend({
  expectedCompanyId: z.guid(),
  expectedUserId: z.guid(),
});
const words = new Intl.Segmenter("en", { granularity: "word" });
const bodyLimit = 4096;

async function readSearchInput(request: Request) {
  const encoding = request.headers.get("Content-Encoding");
  if (
    request.headers.get("Content-Type") !== "application/json" ||
    (encoding !== null && encoding.toLowerCase() !== "identity") ||
    !request.body ||
    Number(request.headers.get("Content-Length")) > bodyLimit
  )
    return null;

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  const reader = request.body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  const bytes = new Uint8Array(bodyLimit);
  let size = 0;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (signal.aborted) return null;
      if (done) {
        const json = new TextDecoder("utf-8", { fatal: true }).decode(
          bytes.subarray(0, size),
        );
        const parsed = formSchema.safeParse(JSON.parse(json) as unknown);
        if (!parsed.success) return null;
        for (const word of words.segment(parsed.data.query)) {
          if (word.isWordLike) return parsed.data;
        }
        return null;
      }
      if (size + value.byteLength > bodyLimit) return null;
      bytes.set(value, size);
      size += value.byteLength;
    }
    return null;
  } catch {
    return null;
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

const errorCodes = {
  400: "invalid_request",
  401: "unauthenticated",
  403: "forbidden",
  503: "unavailable",
} as const;

function failure(status: keyof typeof errorCodes) {
  return Response.json({ code: errorCodes[status] }, { status, headers });
}

export async function POST(request: Request) {
  const origin = appOrigin();
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  function reject(status: keyof typeof errorCodes) {
    void request.body?.cancel().catch(() => {});
    return failure(status);
  }

  if (!origin) return reject(503);
  if (
    request.headers.get("Origin") !== origin.origin ||
    request.headers.get("Host")?.toLowerCase() !== origin.host ||
    (fetchSite !== null && fetchSite !== "same-origin")
  )
    return reject(403);
  if (new URL(request.url).search) return reject(400);

  if (request.headers.get("Accept") !== "application/json") {
    void request.body?.cancel().catch(() => {});
    // A native form submission can occur before hydration. Keep its contents
    // in the body and let the reader return to the form without a search read.
    return new Response(
      '<!doctype html><html lang="en"><meta charset="utf-8"><title>Search documents</title><main><h1>Search documents</h1><p>Search requires JavaScript.</p><a href="/search">Return to search</a></main></html>',
      {
        headers: {
          ...headers,
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'none'; frame-ancestors 'none'",
        },
      },
    );
  }

  const parsed = await readSearchInput(request);
  if (!parsed) return reject(400);
  const { expectedCompanyId, expectedUserId, ...input } = parsed;
  try {
    const session = await getVaultSession(request.signal);
    if (session.status === "unauthenticated") return failure(401);
    if (
      session.status !== "authorized" ||
      session.companyId !== expectedCompanyId ||
      session.userId !== expectedUserId
    )
      return failure(403);

    const window = await searchVault(
      { companyId: session.companyId, userId: session.userId },
      input,
      request.signal,
    );
    request.signal.throwIfAborted();
    return Response.json(window, { headers });
  } catch (error) {
    if (error instanceof VaultError) {
      if (error.code === "invalid_request") return failure(400);
      if (error.code === "unauthenticated") return failure(401);
      if (error.code === "forbidden") return failure(403);
    }
    return failure(503);
  }
}
