import { hasUnsafeAgentNetworkDiagnostics } from "@opencharter/core/server/agent-network-diagnostics";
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

async function sendOnce(
  endpoint: URL,
  credential: string,
  key: string,
  body: string | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const request = endpoint.protocol === "https:" ? requestHttps : requestHttp;
  // A dedicated connection sends one request without redirects or retries.
  const outgoing = request(endpoint, {
    method: body === undefined ? "GET" : "POST",
    agent: false,
    rejectUnauthorized: true,
    signal,
    headers: {
      Authorization: `Bearer ${credential}`,
      apikey: key,
      ...(body === undefined
        ? {}
        : {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          }),
      Accept: "application/json",
      "Accept-Encoding": "identity",
      "Cache-Control": "no-store",
    },
  });
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      outgoing.once("response", resolve);
      outgoing.once("error", reject);
      outgoing.once("upgrade", (_response, socket) => {
        socket.destroy();
        reject(new Error());
      });
      outgoing.end(body);
    });
    return {
      response,
      close() {
        response.destroy();
        if (!outgoing.writableFinished) outgoing.destroy();
      },
    };
  } catch (error) {
    outgoing.destroy();
    throw error;
  }
}

export async function sendEquityRpc(
  origin: URL,
  credential: string,
  operation: EquityRpcOperation,
  body: string,
  signal: AbortSignal,
) {
  const [procedure, requestLimit, responseLimit] = operations[operation];
  if (Buffer.byteLength(body) > requestLimit) throw new Error();
  const { response, close } = await sendOnce(
    new URL(`/rest/v1/rpc/${procedure}`, origin),
    credential,
    credential,
    body,
    signal,
  );
  try {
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
    close();
  }
}

const scenarioOperations = {
  user: ["/auth/v1/user", 0, 64 * 1024],
  grant: ["/rest/v1/rpc/read_equity_workspace_grant", 1024, 4096],
  save: ["/rest/v1/rpc/save_private_scenario", 64 * 1024 + 2048, 128],
  open: ["/rest/v1/rpc/open_private_scenario", 1024, 64 * 1024 + 1024],
} as const;

function normalScenarioResponse(response: IncomingMessage) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const range = header("content-range");
  const applied = header("preference-applied");
  return (
    (range === undefined || range === "0-0/*") &&
    (applied === undefined || applied.trim() === "tx=commit") &&
    header("trailer") === undefined &&
    !(header("content-length") && header("transfer-encoding"))
  );
}

export async function sendScenarioSupabase(
  origin: URL,
  token: string,
  key: string,
  operation: keyof typeof scenarioOperations,
  body: string | undefined,
  signal: AbortSignal,
) {
  const [path, requestLimit, responseLimit] = scenarioOperations[operation];
  if ((body === undefined) !== (operation === "user")) throw new Error();
  if (body !== undefined && Buffer.byteLength(body) > requestLimit)
    throw new Error();
  const endpoint = new URL(path, origin);
  // The journal and history transports use this Auth exchange.
  if (operation === "user" && hasUnsafeAgentNetworkDiagnostics())
    throw new Error();
  const exchange = await sendOnce(endpoint, token, key, body, signal);
  const { response, close } = exchange;
  try {
    const status = response.statusCode ?? 0;
    const authority = operation === "user" || operation === "grant";
    if (authority && [400, 401, 403].includes(status))
      return { status, bytes: null };
    if (
      status !== 200 &&
      (operation !== "save" || ![400, 403, 404, 409, 500].includes(status))
    )
      throw new Error();
    if (!normalScenarioResponse(response)) throw new Error();
    const limit = status === 200 ? responseLimit : 4096;
    const bytes = await readBytes(response, limit, signal);
    if (response.rawTrailers.length > 0) throw new Error();
    return { status, bytes };
  } finally {
    close();
  }
}
