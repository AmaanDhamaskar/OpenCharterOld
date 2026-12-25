import { agentHistoryLimits } from "@opencharter/core";
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { agentBrokerSecretPattern } from "../http/route.ts";
import { claimsSchema } from "../journal/schema.ts";
import { readClaims } from "../readers/compliance/transport.ts";

export const historyMediaType = "application/json; charset=utf-8";
export const historyHeaderCountCeiling = 1_000;
const bearerPattern =
  /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)(?![\s\S])/u;
const forbiddenHeaders = [
  "cookie",
  "cookie2",
  "content-range",
  "expect",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-opencharter-agent-session",
  "x-opencharter-agent-mode",
  "x-opencharter-agent-selection",
];

function authenticateBroker(value: string | undefined, secret: Buffer) {
  if (
    !value ||
    value.length !== secret.length ||
    !agentBrokerSecretPattern.test(value)
  ) {
    return false;
  }
  const candidate = Buffer.from(value);
  try {
    return timingSafeEqual(candidate, secret);
  } finally {
    candidate.fill(0);
  }
}

export function readHistoryHeaders(
  request: IncomingMessage,
  path: string,
  secret: Buffer,
) {
  // Node can truncate the exposed headers once the parser reaches its limit.
  if (request.rawHeaders.length >= 2 * historyHeaderCountCeiling)
    return { status: 400 } as const;

  const headers = request.headersDistinct;
  const single = (name: string) =>
    headers[name]?.length === 1 ? headers[name][0] : undefined;
  if (
    request.url !== path ||
    request.httpVersion !== "1.1" ||
    !single("host") ||
    forbiddenHeaders.some((name) => headers[name] !== undefined) ||
    (headers.connection &&
      !/^(?:close|keep-alive)$/iu.test(single("connection") ?? ""))
  ) {
    return { status: 400 } as const;
  }

  if (!authenticateBroker(single("x-opencharter-worker-secret"), secret))
    return { status: 401 } as const;
  const authorization = single("authorization");
  const accessToken =
    authorization &&
    authorization.length <= agentHistoryLimits.bearerUnits + "Bearer ".length
      ? bearerPattern.exec(authorization)?.[1]
      : undefined;
  if (!accessToken) return { status: 401 } as const;

  if (
    single("content-type") !== historyMediaType ||
    headers["content-encoding"]
  ) {
    return { status: 415 } as const;
  }
  const declared = single("content-length");
  if (!declared || !/^\d+$/u.test(declared) || Number(declared) === 0)
    return { status: 400 } as const;
  const length = Number(declared);
  if (length > agentHistoryLimits.requestBytes) return { status: 413 } as const;

  // Unverified claims may shorten the transport lifetime. T106 verifies the
  // bearer against Supabase Auth before using it for any history operation.
  try {
    const expiresAt = claimsSchema.parse(readClaims(accessToken)).exp * 1000;
    if (expiresAt > Date.now())
      return { status: 200, accessToken, expiresAt, length } as const;
  } catch {
    // Never include credentials or claims in an error.
  }
  return { status: 401 } as const;
}

export async function readHistoryBody(
  request: IncomingMessage,
  bytes: Buffer,
  signal: AbortSignal,
) {
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const data: Buffer = chunk;
    try {
      signal.throwIfAborted();
      const next = size + data.byteLength;
      if (next > agentHistoryLimits.requestBytes) return 413;
      if (next > bytes.byteLength) return 400;
      data.copy(bytes, size);
      size = next;
    } finally {
      data.fill(0);
    }
  }
  if (
    !request.complete ||
    request.rawTrailers.length ||
    size !== bytes.byteLength
  ) {
    return 400;
  }
  return 200;
}
