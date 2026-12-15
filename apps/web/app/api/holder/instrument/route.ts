import "server-only";

import { z } from "zod";
import { appOrigin } from "../../../../lib/auth/config";
import { HolderMappingError } from "../../../../lib/equity/holder-mapping-transport";
import { openHolderWorkspace } from "../../../../lib/equity/holder-view";
import { downloadHolderChoice } from "../../../../lib/equity/holder-view-choices";

export const runtime = "nodejs";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const messages = {
  400: "The download request is invalid.",
  401: "Sign in and reopen My holdings to download a document.",
  403: "The download request was denied.",
  404: "The document is unavailable. Reopen My holdings to see available documents.",
  503: "The download is unavailable. Reopen My holdings to try again.",
} as const;
const formSize = "choice=".length + 36;
const choiceInput = z
  .string()
  .regex(/^choice=[0-9a-f-]{36}$/u)
  .transform((input) => input.slice("choice=".length))
  .pipe(z.uuidv4());

function failure(status: keyof typeof messages) {
  return new Response(messages[status], {
    status,
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
}

async function readChoice(request: Request, signal: AbortSignal) {
  const length = request.headers.get("Content-Length");
  if (
    !request.body ||
    signal.aborted ||
    (length !== null && length !== String(formSize)) ||
    request.headers.has("Content-Encoding") ||
    request.headers.get("Content-Type") !== "application/x-www-form-urlencoded"
  ) {
    void request.body?.cancel().catch(() => {});
    return null;
  }

  const reader = request.body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const body = new Uint8Array(formSize);
    let length = 0;
    while (true) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      if (length + chunk.value.length > formSize) return null;
      body.set(chunk.value, length);
      length += chunk.value.length;
    }
    if (length !== formSize) return null;
    const parsed = choiceInput.safeParse(new TextDecoder().decode(body));
    return parsed.success ? parsed.data : null;
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export function GET() {
  return new Response(null, {
    status: 405,
    headers: { ...headers, Allow: "POST" },
  });
}

export async function POST(request: Request) {
  function reject(status: keyof typeof messages) {
    void request.body?.cancel().catch(() => {});
    return failure(status);
  }

  const origin = appOrigin();
  if (!origin) return reject(503);
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (
    request.headers.get("Origin") !== origin.origin ||
    request.headers.get("Host")?.toLowerCase() !== origin.host ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    return reject(403);
  }
  if (
    new URL(request.url).search ||
    request.headers.has("Sec-Purpose") ||
    request.headers.has("Purpose")
  ) {
    return reject(400);
  }

  let bytes: Uint8Array<ArrayBuffer> | undefined;
  try {
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(35_000),
    ]);
    const choice = await readChoice(
      request,
      AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    );
    if (!choice) return failure(400);
    const workspace = await openHolderWorkspace(signal);
    const result = await downloadHolderChoice(workspace, choice, signal);
    if (result.status === "unauthenticated") return failure(401);
    if (result.status === "unavailable") return failure(503);
    if (result.status !== "authorized") return failure(404);
    bytes = result.bytes;
    signal.throwIfAborted();

    return new Response(bytes, {
      headers: {
        ...headers,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": 'attachment; filename="holder-document.bin"',
      },
    });
  } catch (error) {
    bytes?.fill(0);
    if (error instanceof HolderMappingError) {
      if (error.code === "unauthenticated") return failure(401);
      if (error.code === "forbidden") return failure(404);
    }
    return failure(503);
  }
}
