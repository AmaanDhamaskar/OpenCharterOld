import { createAgentSupabaseFetch } from "@opencharter/core/server/agent-verified-fetch";
import { z } from "zod";
import type { VaultAuthorizer } from "./vault.ts";

const originPattern = /^(https?):\/\/([a-z0-9.[\]:_-]+)\/?$/i;
const authResponseLimit = 64 * 1024;
const authUser = z.object({
  id: z.guid().toLowerCase(),
  is_anonymous: z.unknown().optional(),
});
const memberships = z
  .array(
    z.strictObject({
      company_id: z.guid().toLowerCase(),
      user_id: z.guid().toLowerCase(),
    }),
  )
  .max(1);

export type VaultSessionMode = "standalone" | "agent";
type SessionJsonDecoder = (text: string, headers: Headers) => unknown;
type SessionResponse = { status: number; data?: unknown };

async function fetchSupabase(
  send: typeof fetch,
  url: URL,
  publicKey: string,
  accessToken: string,
  signal: AbortSignal,
  decodeJson: SessionJsonDecoder,
) {
  signal.throwIfAborted();
  if (
    url.protocol === "https:" &&
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0"
  ) {
    return { status: 503 };
  }
  const response = await send(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      apikey: publicKey,
      Accept: "application/json",
      "Accept-Encoding": "identity",
      "Cache-Control": "no-store",
    },
    redirect: "error",
    cache: "no-store",
    signal,
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    return { status: response.status };
  }
  if (
    !response.body ||
    !/^application\/json(?:\s*;|$)/i.test(
      response.headers.get("content-type") ?? "",
    ) ||
    (response.headers.get("content-encoding") ?? "identity").toLowerCase() !==
      "identity" ||
    Number(response.headers.get("content-length")) > authResponseLimit
  ) {
    await response.body?.cancel();
    return { status: 503 };
  }

  const reader = response.body.getReader();
  const bytes = new Uint8Array(authResponseLimit);
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.byteLength > authResponseLimit) return { status: 503 };
      bytes.set(value, size);
      size += value.byteLength;
    }
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes.subarray(0, size));
    const data = decodeJson(text, response.headers);
    return { status: 200, data };
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

type VaultSessionPath =
  "/auth/v1/user" | "/rest/v1/memberships" | "/rest/v1/documents";

export function getVaultSessionTransport(
  env: NodeJS.ProcessEnv,
  mode: VaultSessionMode = "standalone",
  decodeJson: SessionJsonDecoder = (text) => JSON.parse(text),
) {
  const configuredOrigin = env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const match = originPattern.exec(configuredOrigin ?? "");
  if (
    !configuredOrigin ||
    configuredOrigin !== configuredOrigin.trim() ||
    !publicKey ||
    !/^[\x21-\x7e]+$/.test(publicKey) ||
    !match
  )
    return null;
  if (
    match[1].toLowerCase() === "http" &&
    !/^127\.0\.0\.1(?::[0-9]+)?$/.test(match[2])
  )
    return null;
  const origin = URL.parse(configuredOrigin);
  if (!origin) return null;
  const send =
    mode === "agent" ? createAgentSupabaseFetch(origin.origin) : null;

  const request = (
    path: VaultSessionPath,
    accessToken: string,
    signal: AbortSignal,
    params?: URLSearchParams,
  ): Promise<SessionResponse> => {
    const url = new URL(path, origin);
    if (params) url.search = params.toString();
    const response = fetchSupabase(
      send ?? fetch,
      url,
      publicKey,
      accessToken,
      signal,
      decodeJson,
    );
    return send ? response.catch(() => ({ status: 503 })) : response;
  };
  return { url: origin.origin, key: publicKey, request };
}

export function createVaultSessionRequest(
  env: NodeJS.ProcessEnv,
  mode?: VaultSessionMode,
  decodeJson?: SessionJsonDecoder,
) {
  return getVaultSessionTransport(env, mode, decodeJson)?.request ?? null;
}

export function createSupabaseVaultAuthorizer(
  env: NodeJS.ProcessEnv,
): VaultAuthorizer | null {
  const request = createVaultSessionRequest(env);
  if (!request) return null;

  return async ({ userId, companyId, accessToken }, signal) => {
    const user = await verifySupabaseUser(request, accessToken, userId, signal);
    if (user.status !== 200) return user;

    const params = new URLSearchParams({
      select: "company_id,user_id",
      company_id: `eq.${companyId}`,
      user_id: `eq.${user.id}`,
      limit: "2",
    });
    const membershipResponse = await request(
      "/rest/v1/memberships",
      accessToken,
      signal,
      params,
    );
    if (membershipResponse.status === 401 || membershipResponse.status === 403)
      return { status: membershipResponse.status };
    const parsed = memberships.safeParse(membershipResponse.data);
    if (membershipResponse.status !== 200 || !parsed.success)
      return { status: 503 };
    const membership = parsed.data[0];
    if (membership?.company_id !== companyId || membership.user_id !== user.id)
      return { status: 403 };

    return {
      status: 200,
      identity: {
        companyId: membership.company_id,
        userId: user.id,
        accessToken,
      },
    };
  };
}

type SessionRequest = NonNullable<ReturnType<typeof createVaultSessionRequest>>;

export async function verifySupabaseUser(
  request: SessionRequest,
  accessToken: string,
  claimedId: string,
  signal: AbortSignal,
  requireNonAnonymous = false,
) {
  const response = await request("/auth/v1/user", accessToken, signal);
  signal.throwIfAborted();
  if ([400, 401, 403].includes(response.status))
    return { status: 401 } as const;
  const user = authUser.safeParse(response.data);
  if (response.status !== 200 || !user.success) return { status: 503 } as const;
  if (requireNonAnonymous && user.data.is_anonymous !== false)
    return { status: 401 } as const;
  if (user.data.id !== claimedId) return { status: 403 } as const;
  return { status: 200, id: user.data.id } as const;
}
