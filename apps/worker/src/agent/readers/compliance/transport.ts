import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { z } from "zod";
import { parseEquityRpcOrigin } from "../../../equity-rpc-transport.ts";
import { verifyEquityUser } from "../../../equity-session.ts";
import {
  decodeIntegerRpcJson,
  decodeUniqueJson,
} from "../../journal/rpc-json.ts";
import { assertAgentRpcPrivacy } from "../../rpc-privacy.ts";

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const jwt = /^[\w-]+\.([\w-]+)\.[\w-]+(?![\s\S])/u;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const anonClaims = z.object({ role: z.literal("anon") });

export class AccessDenied extends Error {}

export function readClaims(token: string) {
  const payload = jwt.exec(token)?.[1];
  if (!payload) return undefined;
  const bytes = Buffer.from(payload, "base64url");
  try {
    return decodeUniqueJson(utf8.decode(bytes));
  } finally {
    bytes.fill(0);
  }
}

const paths = {
  auth: "/auth/v1/user",
  run: "/rest/v1/rpc/read_agent_run",
  obligations: "/rest/v1/obligations",
} as const;

export function createComplianceTransport(env: NodeJS.ProcessEnv) {
  const origin = parseEquityRpcOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!origin || !key || key.length > 8192) return null;
  try {
    if (
      !/^sb_publishable_[\w-]{16,}(?![\s\S])/u.test(key) &&
      !anonClaims.safeParse(readClaims(key)).success
    ) {
      return null;
    }
  } catch {
    return null;
  }

  const endpoint = origin.origin;
  const send = origin.protocol === "https:" ? requestHttps : requestHttp;
  async function request(
    resource: keyof typeof paths,
    token: string,
    signal: AbortSignal,
    query?: URLSearchParams,
    body?: string,
  ) {
    signal.throwIfAborted();
    const url = new URL(paths[resource], endpoint);
    if (query) url.search = query.toString();
    assertAgentRpcPrivacy();
    const outgoing = send(url, {
      method: body === undefined ? "GET" : "POST",
      agent: false,
      rejectUnauthorized: true,
      signal,
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store",
        apikey: key,
        Authorization: "Bearer " + token,
        ...(resource === "obligations" && { Prefer: "count=exact" }),
        ...(body !== undefined && {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        }),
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
      if (status === 401 || status === 403) throw new AccessDenied();
      const header = (name: string) =>
        response?.headersDistinct[name]?.join(",");
      const range = header("content-range");
      const length = header("content-length");
      const transfer = header("transfer-encoding");
      const limit = { auth: 65536, run: 2048, obligations: 262144 }[resource];
      if (
        (status !== 200 && !(resource === "obligations" && status === 206)) ||
        (resource === "obligations" &&
          header("preference-applied") !== "count=exact") ||
        !jsonType.test(header("content-type") ?? "") ||
        (header("content-encoding") ?? "identity").toLowerCase() !==
          "identity" ||
        (transfer !== undefined &&
          (transfer.toLowerCase() !== "chunked" || length !== undefined)) ||
        (length !== undefined &&
          (!/^\d+$/u.test(length) || Number(length) > limit)) ||
        header("trailer") !== undefined
      ) {
        throw new Error();
      }

      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response) {
        signal.throwIfAborted();
        const bytes: Buffer = chunk;
        size += bytes.byteLength;
        if (size > limit) throw new Error();
        chunks.push(bytes);
      }
      if (
        !response.complete ||
        response.rawTrailers.length > 0 ||
        (length !== undefined && size !== Number(length))
      ) {
        throw new Error();
      }
      const content = utf8.decode(Buffer.concat(chunks, size));
      const data =
        resource === "auth"
          ? decodeUniqueJson(content)
          : decodeIntegerRpcJson(content);
      return { status, range, data };
    } finally {
      response?.destroy();
      if (!outgoing.writableFinished) outgoing.destroy();
    }
  }

  return {
    async verifyUser(token: string, userId: string, signal: AbortSignal) {
      if (token === key) throw new AccessDenied();
      const user = await verifyEquityUser(
        () => request("auth", token, signal),
        token,
        userId,
        signal,
      );
      if (user.status === 401 || user.status === 403) throw new AccessDenied();
      if (user.status !== 200) throw new Error();
    },
    readRun(token: string, args: object, signal: AbortSignal) {
      return request("run", token, signal, undefined, JSON.stringify(args));
    },
    readPage(token: string, query: URLSearchParams, signal: AbortSignal) {
      return request("obligations", token, signal, query);
    },
  };
}
