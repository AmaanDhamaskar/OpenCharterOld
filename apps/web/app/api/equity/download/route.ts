import "server-only";

import { z } from "zod";
import { appOrigin } from "../../../../lib/auth/config";
import {
  downloadSelectionDigest,
  prepareDownloadResponse,
  readDownloadSelection,
} from "../../../../lib/equity/download";
import { withAuthorizedEquityExport } from "../../../../lib/equity/export-authorization";
import { EquityLedgerReadError } from "../../../../lib/equity/ledger-read";

export const runtime = "nodejs";

const inputSchema = z.strictObject({
  format: z.enum(["ocf", "csv"]),
  revision: z
    .string()
    .regex(/^[1-9]\d{0,18}$/u)
    .refine((value) => value.length < 19 || value <= "9223372036854775807"),
  digest: z.string().regex(/^[0-9a-f]{64}$/u),
});

const errors = {
  400: "invalid_request",
  401: "unauthenticated",
  403: "forbidden",
  409: "changed",
  503: "unavailable",
} as const;

function failure(status: keyof typeof errors) {
  return Response.json(
    { code: errors[status] },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

export function GET() {
  return new Response(null, {
    status: 405,
    headers: { Allow: "POST", "Cache-Control": "private, no-store" },
  });
}

export async function POST(request: Request) {
  function reject(status: keyof typeof errors) {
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
    request.headers.has("Sec-Purpose") ||
    request.headers.has("Purpose") ||
    new URL(request.url).search ||
    request.headers.has("Transfer-Encoding") ||
    ![null, "0"].includes(request.headers.get("Content-Length")) ||
    request.signal.aborted
  ) {
    return reject(400);
  }
  const input = inputSchema.safeParse({
    format: request.headers.get("X-Equity-Format"),
    revision: request.headers.get("X-Equity-Revision"),
    digest: request.headers.get("X-Equity-Selection"),
  });
  if (!input.success) return reject(400);

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
  try {
    const { selection, revision, hasIssuer } =
      await readDownloadSelection(signal);
    if (
      input.data.revision !== revision ||
      input.data.digest !== downloadSelectionDigest(selection)
    ) {
      return failure(409);
    }
    if (!hasIssuer) return failure(503);
    const { format } = input.data;
    return await withAuthorizedEquityExport(
      { selection, format },
      (authorized, activity) =>
        prepareDownloadResponse(format, authorized, activity),
      signal,
    );
  } catch (error) {
    if (error instanceof EquityLedgerReadError) {
      if (error.code === "unauthenticated") return failure(401);
      if (error.code === "forbidden") return failure(403);
      if (error.code === "changed") return failure(409);
    }
    return failure(503);
  }
}
