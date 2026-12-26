import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { parseEquityRpcOrigin } from "../../../equity-rpc-transport.ts";
import { createJournalTransport } from "../../journal/transport.ts";
import { maxActionReceiptBytes } from "../actions/receipts.ts";
import { maxReleaseReplyBytes } from "./release.ts";
import { assertAgentRpcPrivacy } from "../../rpc-privacy.ts";

const procedures = {
  binding: "verify_agent_history_binding",
  receipts: "read_agent_history_action_receipts",
  record: "record_agent_history_read",
  confirm: "confirm_agent_history_read",
  release: "verify_agent_history_release",
} as const;

const receiptLimits = {
  receipts: maxActionReceiptBytes,
  release: maxReleaseReplyBytes,
} as const;

const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export class HistoryReplyLost extends Error {}

export class AgentHistoryAccessError extends Error {
  readonly code: "denied" | "unavailable" | "cancelled";

  constructor(code: AgentHistoryAccessError["code"]) {
    super("Agent history access " + code + ".");
    this.code = code;
  }
}

export class AgentHistoryAuthenticationError extends AgentHistoryAccessError {
  constructor() {
    super("denied");
  }
}

async function readBody(
  response: IncomingMessage,
  limit: number,
  signal: AbortSignal,
) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const size = header("content-length");
  const transfer = header("transfer-encoding");
  const range = header("content-range");
  if (
    !jsonType.test(header("content-type") ?? "") ||
    (header("content-encoding") ?? "identity").toLowerCase() !== "identity" ||
    (transfer !== undefined &&
      (transfer.toLowerCase() !== "chunked" || size !== undefined)) ||
    (size !== undefined && (!/^\d+$/u.test(size) || Number(size) > limit)) ||
    (range !== undefined && range !== "0-0/*" && range !== "0-0/1") ||
    header("trailer") !== undefined
  ) {
    throw new Error();
  }

  const bytes = Buffer.alloc(limit);
  let length = 0;
  try {
    const chunks = response[Symbol.asyncIterator]();
    for (;;) {
      signal.throwIfAborted();
      const next = await chunks.next().catch(() => {
        throw new HistoryReplyLost();
      });
      if (next.done) break;
      const chunk: Buffer = next.value;
      if (length + chunk.byteLength > limit) throw new Error();
      chunk.copy(bytes, length);
      length += chunk.byteLength;
    }
    signal.throwIfAborted();
    if (!response.complete) throw new HistoryReplyLost();
    if (
      response.rawTrailers.length ||
      (size !== undefined && length !== Number(size))
    ) {
      throw new Error();
    }
    return utf8.decode(bytes.subarray(0, length));
  } finally {
    bytes.fill(0);
  }
}

export function createHistoryTransport(env: NodeJS.ProcessEnv) {
  const origin = parseEquityRpcOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  const journal = createJournalTransport(env);
  if (!origin || !service || !journal) return null;
  const send = origin.protocol === "https:" ? requestHttps : requestHttp;

  return {
    verifyUser: journal.verifyUser,
    async rpc(
      operation: keyof typeof procedures,
      args: Readonly<{ p_company_id: string }>,
      parent: AbortSignal,
      maxBytes = 4096,
    ) {
      const limit =
        operation === "receipts" || operation === "release"
          ? receiptLimits[operation]
          : 4096;
      if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > limit)
        throw new Error();
      const signal = AbortSignal.any([parent, AbortSignal.timeout(5000)]);
      signal.throwIfAborted();
      const body = JSON.stringify(args);
      const length = Buffer.byteLength(body);
      const requestLimit = operation === "release" ? 8 * 1024 : 4096;
      if (length > requestLimit) throw new Error();

      // Each RPC uses its own connection for a single request.
      assertAgentRpcPrivacy();
      const outgoing = send(
        new URL("/rest/v1/rpc/" + procedures[operation], origin),
        {
          method: "POST",
          agent: false,
          rejectUnauthorized: true,
          signal,
          headers: {
            Authorization: "Bearer " + service,
            apikey: service,
            Accept: "application/json",
            "Accept-Encoding": "identity",
            "Cache-Control": "no-store",
            "Content-Type": "application/json",
            "Content-Length": length,
            Prefer: "tx=commit",
          },
        },
      );
      let response: IncomingMessage | undefined;
      try {
        response = await new Promise<IncomingMessage>((resolve, reject) => {
          outgoing.once("response", resolve);
          outgoing.once("error", () => reject(new HistoryReplyLost()));
          outgoing.once("upgrade", (_response, socket) => {
            socket.destroy();
            reject(new Error());
          });
          outgoing.end(body);
        });
        const preference =
          response.headersDistinct["preference-applied"]?.join(",");
        if (preference !== undefined && preference.trim() !== "tx=commit")
          throw new Error();
        const status = response.statusCode;
        if (status === 401 || status === 403)
          throw new AgentHistoryAccessError("denied");
        if (status === 502 || status === 503 || status === 504)
          throw new HistoryReplyLost();
        if (status !== 200) throw new Error();
        return await readBody(response, maxBytes, signal);
      } finally {
        response?.destroy();
        if (!outgoing.writableFinished) outgoing.destroy();
      }
    },
  };
}
