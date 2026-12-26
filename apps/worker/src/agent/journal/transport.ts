import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { z } from "zod";
import { parseEquityRpcOrigin } from "../../equity-rpc-transport.ts";
import { verifyEquityUser } from "../../equity-session.ts";
import {
  isServiceCredential,
  jwtPayload,
} from "../../holder-replay/transport.ts";
import { createVaultSessionRequest } from "../../vault-auth.ts";
import {
  decodeIntegerRpcJson,
  decodeKeyRpcJson,
  decodeUniqueJson,
} from "./rpc-json.ts";
import { maxCiphertextChars, maxPageSize } from "./schema.ts";
import { assertAgentRpcPrivacy } from "../rpc-privacy.ts";

export const rowOverheadBytes = 1024;
const rowLimit = maxCiphertextChars + rowOverheadBytes;
// PostgreSQL numeric permits 16,383 fractional digits. Both JSONB versions
// may retain that scale. Allow each decimal point and fraction plus 1 KiB
// for the rest of the single key row.
export const keyResponseLimit = 1024 + 2 * (1 + 16_383);
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const procedures = {
  append: "append_agent_run_event",
  key: "resolve_agent_run_journal_key",
  manifest: "read_agent_run_manifest",
  read: "read_agent_run_events",
  reserve: "reserve_agent_model_call",
  settle: "settle_agent_model_call",
} as const;

export class AgentJournalDenied extends Error {
  constructor() {
    super("Agent journal access was denied.");
  }
}

export async function readRows(
  response: IncomingMessage,
  limit: number,
  decode = decodeIntegerRpcJson,
) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const encoding = header("content-encoding")?.toLowerCase();
  const transfer = header("transfer-encoding")?.toLowerCase();
  const declared = header("content-length");
  const range = header("content-range");
  const preference = header("preference-applied");
  const chunked = transfer === "chunked" && declared === undefined;
  const validLength =
    /^\d+$/u.test(declared ?? "") && Number(declared) <= limit;
  if (
    response.statusCode !== 200 ||
    !jsonType.test(header("content-type") ?? "") ||
    (encoding !== undefined && encoding !== "identity") ||
    (transfer !== undefined && !chunked) ||
    (declared !== undefined && !validLength) ||
    (preference !== undefined && preference.trim() !== "tx=commit") ||
    header("trailer") !== undefined
  ) {
    throw new Error();
  }

  let bytes = Buffer.alloc(Math.min(limit, Number(declared ?? 8192)));
  let size = 0;
  for await (const chunk of response) {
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
  if (
    !response.complete ||
    response.rawTrailers.length > 0 ||
    (declared !== undefined && size !== Number(declared))
  ) {
    throw new Error();
  }

  const rows = decode(utf8.decode(bytes.subarray(0, size)));
  if (!Array.isArray(rows)) throw new Error();
  const contentRange = rows.length === 0 ? "*" : `0-${rows.length - 1}`;
  if (
    range !== undefined &&
    range !== `${contentRange}/*` &&
    range !== `${contentRange}/${rows.length}`
  ) {
    throw new Error();
  }
  return { rows: rows as unknown[], bodyBytes: size };
}

function decodeAuthReply(text: string, headers: Headers) {
  const range = headers.get("content-range");
  const preference = headers.get("preference-applied");
  const length = headers.get("content-length");
  if (
    !jsonType.test(headers.get("content-type") ?? "") ||
    (range !== null && range !== "0-0/*") ||
    (preference !== null && preference.trim() !== "tx=commit") ||
    headers.has("trailer") ||
    (length !== null &&
      (headers.has("transfer-encoding") ||
        !/^\d+$/u.test(length) ||
        Number(length) !== Buffer.byteLength(text)))
  ) {
    throw new Error();
  }
  return decodeUniqueJson(text);
}

export function createJournalTransport(env: NodeJS.ProcessEnv) {
  const origin = parseEquityRpcOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const publicKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  const anonClaims = z.object({ role: z.literal("anon") });
  if (
    !origin ||
    !publicKey ||
    !service ||
    service.includes(publicKey) ||
    publicKey.includes(service) ||
    origin.origin.toLowerCase().includes(service.toLowerCase()) ||
    origin.origin.toLowerCase().includes(publicKey.toLowerCase()) ||
    (!/^sb_publishable_[\w-]{16,}(?![\s\S])/u.test(publicKey) &&
      !anonClaims.safeParse(jwtPayload(publicKey)?.claims).success) ||
    !isServiceCredential(service)
  ) {
    return null;
  }
  const request = createVaultSessionRequest(env, "agent", decodeAuthReply);
  if (!request) return null;

  return {
    async verifyUser(token: string, userId: string, signal: AbortSignal) {
      if (token.includes(service) || token.includes(publicKey)) {
        throw new AgentJournalDenied();
      }
      const verified = await verifyEquityUser(request, token, userId, signal);
      if (verified.status === 401 || verified.status === 403) {
        throw new AgentJournalDenied();
      }
      if (verified.status !== 200) throw new Error();
    },
    async rpc(
      operation: keyof typeof procedures,
      args: object,
      maxRows: number,
      signal: AbortSignal,
      checkAuthority: () => void,
      ciphertextAllowance = maxRows * maxCiphertextChars,
    ) {
      if (maxRows < 1 || maxRows > maxPageSize) throw new Error();
      const url = new URL(`/rest/v1/rpc/${procedures[operation]}`, origin);
      const body = JSON.stringify(args);
      const length = Buffer.byteLength(body);
      if (
        length > rowLimit ||
        body.includes(service) ||
        body.includes(publicKey)
      ) {
        throw new Error();
      }
      const send = url.protocol === "https:" ? requestHttps : requestHttp;
      checkAuthority();
      assertAgentRpcPrivacy();
      const outgoing = send(url, {
        method: "POST",
        agent: false,
        rejectUnauthorized: true,
        signal,
        headers: {
          Authorization: `Bearer ${service}`,
          apikey: service,
          Accept: "application/json",
          "Accept-Encoding": "identity",
          "Cache-Control": "no-store, no-cache",
          "Content-Type": "application/json",
          "Content-Length": length,
          Prefer: "tx=commit",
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
        if (response.statusCode === 401 || response.statusCode === 403) {
          throw new AgentJournalDenied();
        }
        const limit = {
          append: 1024,
          key: keyResponseLimit,
          manifest: 2048,
          reserve: 1024,
          settle: 1024,
          read:
            Math.min(ciphertextAllowance, maxRows * maxCiphertextChars) +
            maxRows * rowOverheadBytes,
        }[operation];
        const decode =
          operation === "key" ? decodeKeyRpcJson : decodeIntegerRpcJson;
        return await readRows(response, limit, decode);
      } finally {
        response?.destroy();
        if (!outgoing.writableFinished) outgoing.destroy();
      }
    },
  };
}
