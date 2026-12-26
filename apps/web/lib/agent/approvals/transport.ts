import "server-only";

import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { z } from "zod";
import { supabaseConfig } from "../../auth/config.ts";
import { getEquityWorkerSession } from "../../auth/session.ts";
import { createAgentSupabaseTransport } from "../run/transport.ts";
import { id, timestamp } from "./contracts.ts";

export class LostApprovalReply extends Error {}

const unavailable = { status: "unavailable" } as const;
const replyBytes = 40 * 1024;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const membershipRows = z.tuple([
  z.strictObject({
    company_id: id,
    user_id: id,
    id,
    updated_at: timestamp,
    role: z.literal("admin"),
  }),
]);

export async function bounded<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  cancellation?: AbortSignal,
): Promise<T | typeof unavailable> {
  const timeout = AbortSignal.timeout(10_000);
  const signal = cancellation
    ? AbortSignal.any([cancellation, timeout])
    : timeout;
  let stop: (() => void) | undefined;
  try {
    signal.throwIfAborted();
    const interrupted = new Promise<never>((_, reject) => {
      stop = () => reject(new Error("unavailable"));
      signal.addEventListener("abort", stop, { once: true });
    });
    const result = await Promise.race([interrupted, operation(signal)]);
    signal.throwIfAborted();
    return result;
  } catch {
    return unavailable;
  } finally {
    if (stop) signal.removeEventListener("abort", stop);
  }
}

async function readJson(response: Response, signal: AbortSignal) {
  const body = response.body;
  try {
    signal.throwIfAborted();
    const headers = response.headers;
    const preferences = headers.get("preference-applied") ?? "";
    const badTransaction = preferences
      .split(",")
      .map((entry) => entry.trim())
      .some(
        (entry) =>
          /^tx(?:\s*[=;]|$)/iu.test(entry) &&
          !/^tx\s*=\s*(?:commit|"commit")$/iu.test(entry),
      );
    const length = headers.get("content-length");
    if (
      response.status !== 200 ||
      response.redirected ||
      !body ||
      !jsonType.test(headers.get("content-type") ?? "") ||
      (headers.get("content-encoding") ?? "identity").toLowerCase() !==
        "identity" ||
      badTransaction ||
      (length !== null &&
        (!/^\d+$/u.test(length) || Number(length) > replyBytes))
    ) {
      throw new Error("unavailable");
    }

    const bytes = new Uint8Array(replyBytes);
    const reader = body.getReader();
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    let size = 0;
    try {
      for (;;) {
        const next = await reader.read().catch(() => {
          throw new LostApprovalReply();
        });
        signal.throwIfAborted();
        if (next.done) break;
        if (size + next.value.byteLength > replyBytes)
          throw new Error("unavailable");
        bytes.set(next.value, size);
        size += next.value.byteLength;
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      reader.releaseLock();
    }
    const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
    if (!decoded.ok || (length !== null && Number(length) !== size))
      throw new Error("unavailable");
    return decoded.value;
  } finally {
    void body?.cancel().catch(() => {});
  }
}

type RpcName =
  | "list_pending_agent_actions"
  | "review_agent_action"
  | "decide_agent_action"
  | "read_agent_action_receipt";

export async function openAdministrator(
  companyId: string,
  signal: AbortSignal,
) {
  const config = supabaseConfig();
  if (!config) throw new Error("unavailable");
  const { url, key } = config;
  signal.throwIfAborted();
  const { checkBeforeFetch, requestFetch } = createAgentSupabaseTransport(url);
  const check = () => {
    signal.throwIfAborted();
    checkBeforeFetch();
  };
  const session = await getEquityWorkerSession(signal, check, requestFetch);
  check();
  if (session.status !== "authorized" || session.companyId !== companyId)
    throw new Error("unavailable");

  const { bearer, expiry, verified } = session;
  const actorId = id.parse(verified.user.id);
  function requireLiveSession() {
    check();
    if (expiry <= Date.now()) throw new Error("unavailable");
  }

  async function request(path: string, body?: Record<string, unknown>) {
    requireLiveSession();
    const options: RequestInit = {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: bearer,
        apikey: key,
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store, no-cache",
        Prefer: "handling=strict, timezone=UTC",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      cache: "no-store",
      redirect: "error",
      signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    };
    const response = await requestFetch(new URL(path, url), options).catch(
      () => {
        throw new LostApprovalReply();
      },
    );
    const value = await readJson(response, signal);
    requireLiveSession();
    return value;
  }

  const query = new URLSearchParams({
    select: "company_id,user_id,id,updated_at,role",
    user_id: "eq." + actorId,
    company_id: "eq." + companyId,
    limit: "2",
  });
  const [member] = membershipRows.parse(
    await request("/rest/v1/memberships?" + query),
  );
  if (member.company_id !== companyId || member.user_id !== actorId)
    throw new Error("unavailable");

  return {
    companyId,
    actorId,
    membershipId: member.id,
    membershipUpdatedAt: member.updated_at,
    async recheckSession() {
      const current = await getEquityWorkerSession(
        signal,
        requireLiveSession,
        requestFetch,
      );
      requireLiveSession();
      if (
        current.status !== "authorized" ||
        current.companyId !== companyId ||
        current.verified.user.id !== actorId ||
        current.bearer !== bearer ||
        current.expiry !== expiry
      ) {
        throw new Error("unavailable");
      }
    },
    evidenceControls: {
      companyId,
      userId: actorId,
      bearer,
      signal,
      checkBeforeFetch: requireLiveSession,
      requestFetch,
    },
    rpc(name: RpcName, inputs: Record<string, unknown>) {
      return request("/rest/v1/rpc/" + name, {
        ...inputs,
        p_company_id: companyId,
        p_actor_id: actorId,
        p_membership_id: member.id,
        p_membership_updated_at: member.updated_at,
      });
    },
  };
}
