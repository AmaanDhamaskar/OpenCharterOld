import "server-only";

import { z } from "zod";
import { supabaseConfig } from "../auth/config.ts";
import { getVaultSession } from "../auth/session.ts";
import { VaultError, type VaultRequestTransport } from "../vault/index.ts";
import { grantsCompliance, membershipRow } from "./schemas.ts";

const messages = {
  invalid_request: "Check the obligation fields and try again.",
  unauthenticated: "Sign in to access Compliance.",
  forbidden: "Compliance access is unavailable.",
  not_found: "The obligation is unavailable.",
  conflict:
    "The open obligation is unavailable or has changed. Refresh to see the current record.",
  owner_unavailable: "Choose an eligible owner.",
  evidence_unavailable: "Choose an available Compliance evidence version.",
  unavailable: "The obligation operation is unavailable.",
};

type ErrorCode = keyof typeof messages;

export class ObligationError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode) {
    super(messages[code]);
    this.code = code;
    this.name = "ObligationError";
  }
}

export function parse<S extends z.ZodType>(
  schema: S,
  value: unknown,
  code: "invalid_request" | "unavailable" = "unavailable",
): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new ObligationError(code);
  return result.data;
}

const sqlError = z.object({ code: z.string(), message: z.string() });

function responseError(status: number, data: unknown): ObligationError {
  const result = sqlError.safeParse(data);
  if (status === 401) return new ObligationError("unauthenticated");
  if (result.success) {
    const { code, message } = result.data;
    if (code === "22023") return new ObligationError("invalid_request");
    if (code === "42501") {
      return new ObligationError(
        message === "Obligation owner unavailable"
          ? "owner_unavailable"
          : "forbidden",
      );
    }
    if (code === "P0002") {
      if (message === "Open obligation unavailable or changed")
        return new ObligationError("conflict");
      if (message === "Compliance evidence version unavailable")
        return new ObligationError("evidence_unavailable");
    }
  }
  return new ObligationError(status === 403 ? "forbidden" : "unavailable");
}

async function readJson(response: Response) {
  const limit = 1024 * 1024;
  const mime = response.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (!response.body || mime !== "application/json") {
    void response.body?.cancel().catch(() => {});
    return undefined;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: string[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new ObligationError("unavailable");
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return JSON.parse(parts.join("")) as unknown;
  } catch {
    void reader.cancel().catch(() => {});
    return undefined;
  } finally {
    reader.releaseLock();
  }
}

type Resource =
  | "memberships"
  | "obligations"
  | "rpc/list_company_membership_access"
  | "rpc/save_obligation"
  | "rpc/close_obligation";

export type ComplianceReadControls = VaultRequestTransport & {
  readonly companyId: string;
  readonly userId: string;
  readonly bearer: string;
  readonly signal: AbortSignal;
};

async function openComplianceSession(controls?: ComplianceReadControls) {
  const { checkBeforeFetch, requestFetch } = controls ?? {};
  const timeout = AbortSignal.timeout(10_000);
  const signal = controls
    ? AbortSignal.any([controls.signal, timeout])
    : timeout;
  const config = supabaseConfig();
  if (!config) throw new ObligationError("unavailable");
  const { url: origin, key } = config;
  const session = await getVaultSession(signal, checkBeforeFetch, requestFetch);
  if (session.status !== "authorized")
    throw new ObligationError(session.status);
  const { companyId, userId, bearer, expiry } = session;
  if (
    controls &&
    (companyId !== controls.companyId ||
      userId !== controls.userId ||
      bearer !== controls.bearer)
  ) {
    throw new ObligationError("forbidden");
  }

  function requireLiveSession() {
    if (expiry <= Date.now()) throw new ObligationError("unauthenticated");
    signal.throwIfAborted();
  }

  async function request(
    resource: Resource,
    params: URLSearchParams,
    payload?: object,
  ) {
    requireLiveSession();
    const url = new URL(`/rest/v1/${resource}`, origin);
    url.search = params.toString();
    const body = payload === undefined ? undefined : JSON.stringify(payload);
    checkBeforeFetch?.();
    const response = await (requestFetch ?? fetch)(url, {
      cache: "no-store",
      redirect: "error",
      method: payload === undefined ? "GET" : "POST",
      headers: {
        Accept: "application/json",
        apikey: key,
        Authorization: bearer,
        "Cache-Control": "no-store",
        Prefer: "timezone=UTC",
        ...(payload !== undefined && { "Content-Type": "application/json" }),
      },
      body,
      signal,
    });
    const data = await readJson(response);
    requireLiveSession();
    if (response.status !== 200) throw responseError(response.status, data);
    return data;
  }

  async function readActorMembership() {
    const params = new URLSearchParams({
      select: "company_id,user_id,role,workspace_scopes",
      company_id: `eq.${companyId}`,
      user_id: `eq.${userId}`,
      limit: "2",
    });
    const [membership] = parse(
      z.array(membershipRow).max(1),
      await request("memberships", params),
    );
    if (!membership) throw new ObligationError("forbidden");
    if (membership.company_id !== companyId || membership.user_id !== userId)
      throw new ObligationError("unavailable");
    return membership;
  }

  const membership = await readActorMembership();
  if (!grantsCompliance(membership)) throw new ObligationError("forbidden");

  return {
    access: { companyId, userId, role: membership.role },
    request,
    requireLiveSession,
    readActorMembership,
  };
}

export type ComplianceSession = Awaited<
  ReturnType<typeof openComplianceSession>
>;

export async function withComplianceSession<T>(
  operation: (session: ComplianceSession) => Promise<T> | T,
  controls?: ComplianceReadControls,
) {
  try {
    const session = await openComplianceSession(controls);
    const result = await operation(session);
    session.requireLiveSession();
    controls?.checkBeforeFetch?.();
    return result;
  } catch (error) {
    if (error instanceof ObligationError) throw error;
    if (
      error instanceof VaultError &&
      (error.code === "unauthenticated" || error.code === "forbidden")
    ) {
      throw new ObligationError(error.code);
    }
    throw new ObligationError("unavailable");
  }
}

export function getComplianceAccess() {
  return withComplianceSession(({ access }) => access);
}
