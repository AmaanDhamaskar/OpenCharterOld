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

function isServiceCredential(token: string) {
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
  response: Response,
  limit: number,
  { signal, check }: Activity,
) {
  const encoding = response.headers.get("content-encoding");
  const length = response.headers.get("content-length");
  if (
    response.redirected ||
    !response.body ||
    !jsonType.test(response.headers.get("content-type") ?? "") ||
    (encoding !== null && encoding.toLowerCase() !== "identity") ||
    (length !== null && (!/^\d+$/u.test(length) || Number(length) > limit))
  ) {
    throw unavailable();
  }

  const reader = response.body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  let bytes = new Uint8Array(Math.min(limit, Number(length ?? 8192)));
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      check();
      if (done) break;
      const nextSize = size + value.byteLength;
      if (nextSize > limit) throw unavailable();
      if (nextSize > bytes.byteLength) {
        const grown = new Uint8Array(
          Math.min(limit, Math.max(nextSize, bytes.byteLength * 2)),
        );
        grown.set(bytes);
        bytes = grown;
      }
      bytes.set(value, size);
      size = nextSize;
    }
    if (length !== null && size !== Number(length)) throw unavailable();
    return bytes.subarray(0, size);
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

const rpcPaths = {
  mapping: "/rest/v1/rpc/read_holder_mapping",
  page: "/rest/v1/rpc/read_holder_replay_page",
  confirm: "/rest/v1/rpc/confirm_holder_replay",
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
  ) {
    activity.check();
    return fetch(new URL(path, endpoint), {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        apikey,
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store, no-cache",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(path === rpcPaths.confirm ? { Prefer: "tx=commit" } : {}),
      },
      redirect: "error",
      cache: "no-store",
      signal: activity.signal,
      body,
    });
  }

  async function rpc(
    operation: keyof typeof rpcPaths,
    token: string,
    args: object,
    activity: Activity,
    remainingBytes = metadataLimit,
  ) {
    const response = await request(
      rpcPaths[operation],
      operation === "mapping" ? credentials.key : credentials.service,
      token,
      activity,
      JSON.stringify(args),
    );
    try {
      activity.check();
      if (response.status === 401)
        throw new HolderReplayError("unauthenticated");
      if (response.status === 403) throw new HolderReplayError("forbidden");
      const range = response.headers.get("content-range");
      if (
        response.status !== 200 ||
        (range !== null && range !== "0-0/*" && range !== "0-0/1") ||
        hasUnconfirmedTransaction(
          response.headers.get("preference-applied") ?? "",
        )
      ) {
        throw unavailable();
      }
      const bytes = await readBytes(
        response,
        Math.min(PROPOSAL_JSON_MAX_BYTES, remainingBytes),
        activity,
      );
      const decoded = decodeProposalJsonBytes(bytes);
      if (!decoded.ok) throw unavailable();
      activity.check();
      return { value: decoded.value, bytes: bytes.byteLength };
    } finally {
      void response.body?.cancel().catch(() => {});
    }
  }

  return {
    async verifyUser(token: string, activity: Activity) {
      const response = await request("/auth/v1/user", key, token, activity);
      try {
        activity.check();
        if (response.status !== 200) return { status: response.status };
        const bytes = await readBytes(response, userLimit, activity);
        const data: unknown = JSON.parse(utf8.decode(bytes));
        if (!confirmedUser.safeParse(data).success) return { status: 401 };
        return { status: 200, data };
      } finally {
        void response.body?.cancel().catch(() => {});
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
  };
}
