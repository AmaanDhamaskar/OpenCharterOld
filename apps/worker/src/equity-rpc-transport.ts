import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import {
  equityReviewMetadataLimits,
  PROPOSAL_JSON_MAX_BYTES,
} from "@opencharter/equity/server";

const operations = {
  recordProposal: [
    "record_equity_proposal",
    PROPOSAL_JSON_MAX_BYTES,
    equityReviewMetadataLimits.receiptBytes,
  ],
  readExecutionInput: [
    "read_approved_equity_proposal",
    4096,
    PROPOSAL_JSON_MAX_BYTES,
  ],
  recoverPosting: [
    "commit_equity_posting",
    4096,
    equityReviewMetadataLimits.receiptBytes,
  ],
  commitPosting: [
    "commit_equity_posting",
    PROPOSAL_JSON_MAX_BYTES,
    equityReviewMetadataLimits.receiptBytes,
  ],
} as const;
export type EquityRpcOperation = keyof typeof operations;

const jsonType =
  /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;
const originPattern =
  /^(https?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::([0-9]+))?\/?$/i;

export function parseEquityRpcOrigin(input: string | undefined) {
  const match = originPattern.exec(input ?? "");
  if (
    !match ||
    match[0] !== input ||
    (match[1].toLowerCase() === "http" && match[2] !== "127.0.0.1") ||
    (match[3] && Number(match[3]) === 0)
  )
    return null;
  return URL.parse(match[0]);
}

export function equityRpcRequestLimit(operation: EquityRpcOperation) {
  return operations[operation][1];
}

function hasUnconfirmedTransaction(response: IncomingMessage) {
  return response.headersDistinct["preference-applied"]?.some((field) =>
    field.split(",").some((entry) => {
      const preference = entry.trim();
      return (
        /^tx(?:\s*[=;]|$)/i.test(preference) &&
        !/^tx\s*=\s*(?:commit|"commit")$/i.test(preference)
      );
    }),
  );
}

async function readBytes(
  response: IncomingMessage,
  limit: number,
  signal: AbortSignal,
) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const encoding = header("content-encoding")?.toLowerCase();
  const transfer = header("transfer-encoding")?.toLowerCase();
  const length = header("content-length");
  if (
    !jsonType.test(header("content-type") ?? "") ||
    (encoding !== undefined && encoding !== "identity") ||
    (transfer !== undefined && transfer !== "chunked") ||
    (length !== undefined && (!/^\d+$/u.test(length) || Number(length) > limit))
  ) {
    throw new Error();
  }

  let bytes = Buffer.alloc(Math.min(64 * 1024, Number(length ?? limit)));
  let size = 0;
  for await (const chunk of response) {
    signal.throwIfAborted();
    const data: Buffer = chunk;
    const nextSize = size + data.byteLength;
    if (nextSize > limit) throw new Error();
    if (nextSize > bytes.byteLength) {
      const grown = Buffer.alloc(
        Math.min(limit, Math.max(nextSize, bytes.byteLength * 2)),
      );
      bytes.copy(grown, 0, 0, size);
      bytes = grown;
    }
    data.copy(bytes, size);
    size = nextSize;
  }
  if (!response.complete || (length !== undefined && size !== Number(length))) {
    throw new Error();
  }
  return bytes.subarray(0, size);
}

export async function sendEquityRpc(
  origin: URL,
  credential: string,
  operation: EquityRpcOperation,
  body: string,
  signal: AbortSignal,
) {
  const [procedure, requestLimit, responseLimit] = operations[operation];
  const length = Buffer.byteLength(body);
  if (length > requestLimit) throw new Error();
  signal.throwIfAborted();
  const endpoint = new URL(`/rest/v1/rpc/${procedure}`, origin);
  const request = endpoint.protocol === "https:" ? requestHttps : requestHttp;
  // A dedicated connection sends one POST without redirect or retry handling.
  const outgoing = request(endpoint, {
    method: "POST",
    agent: false,
    rejectUnauthorized: true,
    signal,
    headers: {
      Authorization: `Bearer ${credential}`,
      apikey: credential,
      "Content-Type": "application/json",
      "Content-Length": length,
      Accept: "application/json",
      "Accept-Encoding": "identity",
      "Cache-Control": "no-store",
    },
  });
  let response: IncomingMessage | undefined;
  try {
    response = await new Promise<IncomingMessage>((resolve, reject) => {
      outgoing.once("response", resolve);
      outgoing.once("error", reject);
      outgoing.once("upgrade", (_response, socket) => {
        socket.destroy();
        reject(new Error());
      });
      outgoing.end(body);
    });
    const status = response.statusCode ?? 0;
    if (![200, 400, 403, 409, 413, 500].includes(status)) throw new Error();
    const writes =
      operation === "recordProposal" || operation === "commitPosting";
    if (status === 200 && writes && hasUnconfirmedTransaction(response)) {
      throw new Error();
    }
    const bytes = await readBytes(
      response,
      status === 200 ? responseLimit : 4096,
      signal,
    );
    return { status, bytes };
  } finally {
    response?.destroy();
    if (!outgoing.writableFinished) outgoing.destroy();
  }
}
