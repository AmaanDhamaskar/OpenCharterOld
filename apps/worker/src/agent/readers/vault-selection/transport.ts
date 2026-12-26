import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { z } from "zod";
import { parseEquityRpcOrigin } from "../../../equity-rpc-transport.ts";
import {
  isServiceCredential,
  jwtPayload,
} from "../../../holder-replay/transport.ts";
import {
  decodeIntegerRpcJson,
  decodeUniqueJson,
} from "../../journal/rpc-json.ts";
import { assertAgentRpcPrivacy } from "../../rpc-privacy.ts";

const maxBytes = 64 * 1024;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const paths = {
  user: "/auth/v1/user",
  membership: "/rest/v1/memberships",
  status: "/rest/v1/rpc/get_document_extraction_status",
} as const;

export function unavailable() {
  return new Error("Vault selection is unavailable.");
}

async function readJson(
  response: IncomingMessage,
  signal: AbortSignal,
  auth: boolean,
) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const encoding = header("content-encoding")?.toLowerCase();
  const transfer = header("transfer-encoding")?.toLowerCase();
  const length = header("content-length");
  if (
    !jsonType.test(header("content-type") ?? "") ||
    (encoding !== undefined && encoding !== "identity") ||
    (transfer !== undefined &&
      (transfer !== "chunked" || length !== undefined)) ||
    (length !== undefined &&
      (!/^\d+$/u.test(length) || Number(length) > maxBytes)) ||
    header("trailer") !== undefined
  ) {
    throw unavailable();
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    signal.throwIfAborted();
    const bytes: Buffer = chunk;
    size += bytes.byteLength;
    if (size > maxBytes) throw unavailable();
    chunks.push(bytes);
  }
  if (
    !response.complete ||
    response.rawTrailers.length ||
    (length !== undefined && size !== Number(length))
  ) {
    throw unavailable();
  }

  const json = utf8.decode(Buffer.concat(chunks, size));
  return auth ? decodeUniqueJson(json) : decodeIntegerRpcJson(json);
}

export function createSelectionTransport(env: NodeJS.ProcessEnv) {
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

  const base = origin;
  const credentials = { publicKey, service };

  async function request(
    operation: keyof typeof paths,
    token: string,
    signal: AbortSignal,
    params?: URLSearchParams,
    args?: object,
  ) {
    signal.throwIfAborted();
    const { publicKey, service } = credentials;
    if (token.includes(publicKey) || token.includes(service))
      throw unavailable();
    const endpoint = new URL(paths[operation], base);
    if (params) endpoint.search = params.toString();
    const body = args === undefined ? undefined : JSON.stringify(args);
    const send = endpoint.protocol === "https:" ? requestHttps : requestHttp;
    const credential = operation === "status" ? service : token;
    const key = operation === "status" ? service : publicKey;
    assertAgentRpcPrivacy();
    const outgoing = send(endpoint, {
      method: body === undefined ? "GET" : "POST",
      agent: false,
      rejectUnauthorized: true,
      signal,
      headers: {
        Authorization: `Bearer ${credential}`,
        apikey: key,
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store",
        ...(operation === "membership" ? { Prefer: "timezone=UTC" } : {}),
        ...(body === undefined
          ? {}
          : {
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
          reject(unavailable());
        });
        outgoing.end(body);
      });
      const status = response.statusCode ?? 0;
      if (operation === "user" && [400, 401, 403].includes(status))
        return { status };
      if (
        status !== 200 &&
        !(operation === "status" && [400, 404, 500].includes(status))
      ) {
        throw unavailable();
      }
      const data = await readJson(response, signal, operation === "user");
      const range = response.headersDistinct["content-range"]?.join(",");
      if (range !== undefined) {
        const count = Array.isArray(data) ? data.length : 1;
        const interval = count === 0 ? "*" : `0-${count - 1}`;
        if (range !== `${interval}/*` && range !== `${interval}/${count}`)
          throw unavailable();
      }
      signal.throwIfAborted();
      return { status, data };
    } finally {
      response?.destroy();
      if (!outgoing.writableFinished) outgoing.destroy();
    }
  }

  return request;
}
