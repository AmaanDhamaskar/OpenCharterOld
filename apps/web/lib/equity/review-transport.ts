import "server-only";

import { request as http, type IncomingMessage } from "node:http";
import { request as https } from "node:https";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { z } from "zod";
import type { supabaseConfig } from "../auth/config";

const messages = {
  invalid_request: "The Equity review request is invalid.",
  unauthenticated: "Sign in to access Equity review.",
  forbidden: "Equity review access was denied.",
  changed:
    "The Equity review is unavailable or has changed. Reload and try again.",
  unavailable: "Equity review is unavailable.",
  uncertain: "The Equity decision remains unconfirmed.",
  cancelled: "The Equity review request was cancelled.",
  timeout: "The Equity review request timed out.",
} as const;

export class EquityReviewError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "EquityReviewError";
  }
}

export type ReviewConnection = NonNullable<
  ReturnType<typeof supabaseConfig>
> & { bearer: string };
export type ReviewRequest = { signal: AbortSignal; check: () => void };

const rpcProcedures = {
  page: "/rest/v1/rpc/list_pending_equity_proposals",
  detail: "/rest/v1/rpc/read_pending_equity_proposal",
  recovery: "/rest/v1/rpc/read_equity_decision_status",
} as const;
const errorBytes = 2 * 1024;
const changedError = z.object({
  code: z.literal("P0002"),
  message: z.string(),
  details: z.string().nullish(),
  hint: z.string().nullish(),
});

async function requestJson(
  { url, key, bearer }: ReviewConnection,
  path: string,
  { signal, check }: ReviewRequest,
  limit: number,
  rpc?: { body: string; pending: boolean },
) {
  const body = rpc?.body;
  const endpoint = new URL(path, url);
  // Use Node transport directly so the request cannot enter a framework cache.
  const request = endpoint.protocol === "https:" ? https : http;
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    check();
    const outgoing = request(
      endpoint,
      {
        method: body === undefined ? "GET" : "POST",
        agent: false,
        maxHeaderSize: 16 * 1024,
        signal,
        headers: {
          apikey: key,
          Authorization: bearer,
          Accept: "application/json",
          "Accept-Encoding": "identity",
          "Cache-Control": "no-store, no-cache",
          ...(body === undefined
            ? { Prefer: "handling=strict, timezone=UTC" }
            : {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(body),
              }),
        },
      },
      resolve,
    );
    outgoing.once("error", reject);
    outgoing.once("upgrade", (_response, socket) => {
      socket.destroy();
      reject(new EquityReviewError("unavailable"));
    });
    outgoing.end(body);
  });

  try {
    check();
    const status = response.statusCode;
    if (status === 401) throw new EquityReviewError("unauthenticated");
    if (status === 403) throw new EquityReviewError("forbidden");
    // PostgREST uses 500 for P0002 and 404 when the RPC is missing.
    const checkForChange = status === 500 && rpc?.pending;
    if (status !== 200 && !checkForChange)
      throw new EquityReviewError("unavailable");
    const responseLimit = checkForChange ? errorBytes : limit;
    const {
      "content-type": mime = "",
      "content-length": length,
      "content-encoding": encoding,
    } = response.headers;
    if (
      !/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu.test(
        mime,
      ) ||
      (encoding !== undefined && encoding.toLowerCase() !== "identity") ||
      response.headersDistinct["content-type"]?.length !== 1 ||
      (length !== undefined &&
        (!/^[0-9]+$/u.test(length) || Number(length) > responseLimit))
    ) {
      throw new EquityReviewError("unavailable");
    }

    let size = 0;
    let bytes = Buffer.alloc(
      Math.min(Number(length ?? responseLimit), 64 * 1024),
    );
    for await (const chunk of response as AsyncIterable<Buffer>) {
      check();
      const nextSize = size + chunk.byteLength;
      if (nextSize > responseLimit) throw new EquityReviewError("unavailable");
      if (nextSize > bytes.length) {
        const larger = Buffer.alloc(
          Math.min(responseLimit, Math.max(nextSize, bytes.length * 2)),
        );
        bytes.copy(larger, 0, 0, size);
        bytes = larger;
      }
      chunk.copy(bytes, size);
      size = nextSize;
    }
    check();
    if (!response.complete || (length !== undefined && size !== Number(length)))
      throw new EquityReviewError("unavailable");
    const payload = bytes.subarray(0, size);
    if (checkForChange) {
      const decoded = decodeProposalJsonBytes(payload);
      const changed =
        decoded.ok && changedError.safeParse(decoded.value).success;
      check();
      throw new EquityReviewError(changed ? "changed" : "unavailable");
    }
    return payload;
  } finally {
    response.destroy();
  }
}

export function readReviewRpc(
  connection: ReviewConnection,
  operation: keyof typeof rpcProcedures,
  parameters: object,
  limit: number,
  request: ReviewRequest,
) {
  return requestJson(connection, rpcProcedures[operation], request, limit, {
    body: JSON.stringify(parameters),
    pending: operation !== "recovery",
  });
}

export async function readReviewMembership(
  connection: ReviewConnection,
  companyId: string,
  actorId: string,
  request: ReviewRequest,
): Promise<unknown> {
  const query = new URLSearchParams({
    select: "id,company_id,user_id,updated_at,role,workspace_scopes",
    company_id: `eq.${companyId}`,
    user_id: `eq.${actorId}`,
    limit: "2",
  });
  const body = await requestJson(
    connection,
    `/rest/v1/memberships?${query}`,
    request,
    8 * 1024,
  );
  const decoded = decodeProposalJsonBytes(body);
  request.check();
  if (!decoded.ok) throw new EquityReviewError("unavailable");
  return decoded.value;
}
