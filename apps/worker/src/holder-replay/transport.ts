import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import {
  decodeProposalJsonBytes,
  PROPOSAL_JSON_MAX_BYTES,
} from "@opencharter/equity/server";
import { z } from "zod";
import { parseEquityRpcOrigin } from "../equity-rpc-transport.ts";

const metadataLimit = 4 * 1024;
const userLimit = 64 * 1024;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const confirmedUser = z.object({
  email_confirmed_at: z.iso.datetime({ offset: true }),
});

const messages = {
  invalid_request: "The holder replay request is invalid.",
  unauthenticated: "The holder session could not be verified.",
  forbidden: "Holder replay access was denied.",
  unavailable: "Holder replay is unavailable.",
  cancelled: "The holder replay request was cancelled.",
  timeout: "The holder replay request timed out.",
} as const;

export class HolderReplayError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.name = "HolderReplayError";
    this.code = code;
  }
}

export function unavailable() {
  return new HolderReplayError("unavailable");
}

export function jwtPayload(token: string) {
  if (token.length > 8192) return;
  const segments = /^([\w-]+)\.([\w-]+)\.([\w-]+)$/u.exec(token);
  if (!segments || segments[0] !== token) return;
  try {
    const claims: unknown = JSON.parse(
      utf8.decode(Buffer.from(segments[2], "base64url")),
    );
    return { claims, header: segments[1], signature: segments[3] };
  } catch {
    return;
  }
}

export function isServiceCredential(token: string) {
  const jwt = jwtPayload(token);
  if (!jwt || Buffer.from(jwt.signature, "base64url").byteLength !== 32)
    return false;
  try {
    const header: unknown = JSON.parse(
      utf8.decode(Buffer.from(jwt.header, "base64url")),
    );
    return (
      z.object({ alg: z.literal("HS256") }).safeParse(header).success &&
      z.object({ role: z.literal("service_role") }).safeParse(jwt.claims)
        .success
    );
  } catch {
    return false;
  }
}

type Activity = {
  signal: AbortSignal;
  check: () => void;
};

function hasUnconfirmedTransaction(applied: string) {
  return applied.split(",").some((entry) => {
    const preference = entry.trim();
    return (
      /^tx(?:\s*[=;]|$)/iu.test(preference) &&
      !/^tx\s*=\s*(?:commit|"commit")$/iu.test(preference)
    );
  });
}

async function readBytes(
  response: IncomingMessage,
  limit: number,
  { check }: Activity,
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
    throw unavailable();
  }

  let bytes = Buffer.alloc(Math.min(limit, Number(length ?? 8192)));
  let size = 0;
  for await (const chunk of response) {
    check();
    const data: Buffer = chunk;
    const nextSize = size + data.byteLength;
    if (nextSize > limit) throw unavailable();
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
    throw unavailable();
  }
  return bytes.subarray(0, size);
}

const rpcPaths = {
  mapping: "/rest/v1/rpc/read_holder_mapping",
  page: "/rest/v1/rpc/read_holder_replay_page",
  confirm: "/rest/v1/rpc/confirm_holder_replay",
  listInstruments: "/rest/v1/rpc/list_holder_instruments",
  confirmInstrument: "/rest/v1/rpc/confirm_holder_instrument",
} as const;

export function createHolderReplayTransport(env: NodeJS.ProcessEnv) {
  const origin = parseEquityRpcOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  const anonJwt = z.object({ role: z.literal("anon") });
  if (
    !origin ||
    !key ||
    !service ||
    service.includes(key) ||
    key.includes(service) ||
    origin.origin.toLowerCase().includes(service.toLowerCase()) ||
    (!/^sb_publishable_[\w-]{16,}(?![\s\S])/u.test(key) &&
      !anonJwt.safeParse(jwtPayload(key)?.claims).success) ||
    !isServiceCredential(service)
  ) {
    return null;
  }

  const endpoint = origin.origin;
  const credentials = { key, service };

  function request(
    path: "/auth/v1/user" | (typeof rpcPaths)[keyof typeof rpcPaths],
    apikey: string,
    token: string,
    activity: Activity,
    body?: string,
    requireCommit = false,
  ) {
    activity.check();
    const url = new URL(path, endpoint);
    const send = url.protocol === "https:" ? requestHttps : requestHttp;
    // A one-use agent connects directly even with a process-wide proxy.
    const outgoing = send(url, {
      method: body === undefined ? "GET" : "POST",
      agent: false,
      rejectUnauthorized: true,
      signal: activity.signal,
      headers: {
        Authorization: "Bearer " + token,
        apikey,
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store, no-cache",
        ...(body === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(body),
            }),
        ...(requireCommit ? { Prefer: "tx=commit" } : {}),
      },
    });
    return new Promise<IncomingMessage>((resolve, reject) => {
      outgoing.once("response", resolve);
      outgoing.once("error", reject);
      outgoing.once("upgrade", (_response, socket) => {
        socket.destroy();
        reject(unavailable());
      });
      outgoing.end(body);
    });
  }

  async function rpc(
    operation: keyof typeof rpcPaths,
    token: string,
    args: object,
    activity: Activity,
    remainingBytes = metadataLimit,
  ) {
    const audited =
      operation === "listInstruments" || operation === "confirmInstrument";
    const response = await request(
      rpcPaths[operation],
      operation === "mapping" ? credentials.key : credentials.service,
      token,
      activity,
      JSON.stringify(args),
      audited || operation === "confirm",
    );
    try {
      activity.check();
      const status = response.statusCode;
      if (status === 401) throw new HolderReplayError("unauthenticated");
      if (status === 403) throw new HolderReplayError("forbidden");
      const range = response.headersDistinct["content-range"]?.join(",");
      if (
        status !== 200 ||
        (range !== undefined && range !== "0-0/*" && range !== "0-0/1") ||
        hasUnconfirmedTransaction(
          response.headersDistinct["preference-applied"]?.join(",") ?? "",
        )
      ) {
        throw unavailable();
      }
      const bytes = await readBytes(
        response,
        Math.min(PROPOSAL_JSON_MAX_BYTES, remainingBytes),
        activity,
      );
      if (audited && response.rawTrailers.length > 0) throw unavailable();
      const decoded = decodeProposalJsonBytes(bytes);
      if (!decoded.ok) throw unavailable();
      activity.check();
      return { value: decoded.value, bytes: bytes.byteLength };
    } finally {
      response.destroy();
    }
  }

  return {
    async verifyUser(token: string, activity: Activity) {
      const response = await request("/auth/v1/user", key, token, activity);
      try {
        activity.check();
        const status = response.statusCode ?? 0;
        if (status !== 200) return { status };
        const bytes = await readBytes(response, userLimit, activity);
        const data: unknown = JSON.parse(utf8.decode(bytes));
        if (!confirmedUser.safeParse(data).success) return { status: 401 };
        return { status: 200, data };
      } finally {
        response.destroy();
      }
    },
    isDistinctBearer(token: string) {
      return token !== service && token !== key;
    },
    mapping(token: string, args: object, activity: Activity) {
      return rpc("mapping", token, args, activity);
    },
    page(args: object, activity: Activity, remainingBytes: number) {
      return rpc("page", service, args, activity, remainingBytes);
    },
    confirm(args: object, activity: Activity) {
      return rpc("confirm", service, args, activity);
    },
    listInstruments(args: object, activity: Activity) {
      return rpc(
        "listInstruments",
        service,
        args,
        activity,
        PROPOSAL_JSON_MAX_BYTES,
      );
    },
    confirmInstrument(args: object, activity: Activity, limit: number) {
      return rpc("confirmInstrument", service, args, activity, limit);
    },
  };
}

export type HolderReplayTransport = NonNullable<
  ReturnType<typeof createHolderReplayTransport>
>;
