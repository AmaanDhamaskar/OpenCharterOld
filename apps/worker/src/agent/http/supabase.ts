import { deriveAgentRunGrant, type AgentWireRequest } from "@opencharter/core";
import { z } from "zod";
import { createSupabaseEquityAuthorizer } from "../../equity-auth.ts";
import { parseEquityRpcOrigin } from "../../equity-rpc-transport.ts";
import { decodeIntegerRpcJson } from "../journal/rpc-json.ts";
import { claimsSchema } from "../journal/schema.ts";
import { readClaims } from "../readers/compliance/transport.ts";

const id = claimsSchema.shape.sub;
const receipt = z.tuple([
  z.strictObject({
    run_id: id,
    workspace_scope: z.string(),
    task: z.string(),
    status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
    created_at: z.iso.datetime({ offset: true }),
  }),
]);
const keys = z.tuple([
  z.strictObject({
    company_id: id,
    wrapped_key: z.record(z.string(), z.unknown()),
  }),
]);
const jsonType =
  /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/iu;
const replyBytes = 4096;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export class AgentRouteDenied extends Error {}

async function readJson(response: Response, signal: AbortSignal) {
  const { body, headers } = response;
  try {
    if (response.status === 401 || response.status === 403)
      throw new AgentRouteDenied();
    const length = headers.get("content-length");
    if (
      response.status !== 200 ||
      !body ||
      !jsonType.test(headers.get("content-type") ?? "") ||
      (headers.get("content-encoding") ?? "identity").toLowerCase() !==
        "identity" ||
      (length !== null &&
        (!/^\d+$/u.test(length) || Number(length) > replyBytes))
    ) {
      throw new Error();
    }
    const reader = body.getReader();
    const bytes = new Uint8Array(replyBytes);
    let size = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        if (size + value.byteLength > replyBytes) throw new Error();
        bytes.set(value, size);
        size += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
    if (length !== null && size !== Number(length)) throw new Error();
    return decodeIntegerRpcJson(utf8.decode(bytes.subarray(0, size)));
  } finally {
    void body?.cancel().catch(() => {});
  }
}

export function createAgentRouteSupabase(env: NodeJS.ProcessEnv) {
  const origin = parseEquityRpcOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  const authorize = createSupabaseEquityAuthorizer(env);
  if (!origin || !anon || !service || !authorize) return null;

  async function lookup(
    url: URL,
    key: string,
    bearer: string,
    signal: AbortSignal,
    payload?: object,
  ) {
    signal.throwIfAborted();
    const response = await fetch(url, {
      method: payload ? "POST" : "GET",
      headers: {
        apikey: key,
        Authorization: "Bearer " + bearer,
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store",
        ...(payload && {
          "Content-Type": "application/json",
          Prefer: "tx=commit",
        }),
      },
      redirect: "error",
      cache: "no-store",
      body: payload && JSON.stringify(payload),
      signal,
    });
    const preference = response.headers.get("preference-applied");
    if (preference !== null && preference.toLowerCase() !== "tx=commit") {
      void response.body?.cancel().catch(() => {});
      throw new Error();
    }
    return readJson(response, signal);
  }

  return {
    async readWrappedCompanyKey(companyId: string, signal: AbortSignal) {
      if (!id.safeParse(companyId).success) throw new AgentRouteDenied();
      const url = new URL("/rest/v1/company_keys", origin);
      url.search = new URLSearchParams({
        select: "company_id,wrapped_key",
        company_id: "eq." + companyId,
        limit: "2",
      }).toString();
      const [row] = keys.parse(await lookup(url, service, service, signal));
      if (row.company_id !== companyId) throw new AgentRouteDenied();
      return row.wrapped_key;
    },

    async confirmRegistration(
      request: AgentWireRequest,
      accessToken: string,
      originalSessionId: string,
      signal: AbortSignal,
    ) {
      const { run, runId, requestId } = request.binding;
      if (run.kind !== "interactive" || accessToken.length > 8192)
        throw new AgentRouteDenied();
      const claims = (() => {
        try {
          return claimsSchema.safeParse(readClaims(accessToken));
        } catch {
          throw new AgentRouteDenied();
        }
      })();
      if (
        !claims.success ||
        claims.data.sub !== run.userId ||
        claims.data.session_id !== originalSessionId ||
        accessToken === anon ||
        accessToken === service
      ) {
        throw new AgentRouteDenied();
      }
      const expiry = claims.data.exp * 1000;
      const checkExpiry = () => {
        signal.throwIfAborted();
        if (expiry <= Date.now()) throw new AgentRouteDenied();
      };
      const reauthorize = async () => {
        checkExpiry();
        const current = await authorize(
          { company_id: run.companyId, actor_id: run.userId },
          accessToken,
          signal,
        );
        checkExpiry();
        if (current.status === 503) throw new Error();
        if (current.status !== 200) throw new AgentRouteDenied();
        const member = current.grant;
        const [seconds, fraction = ""] = member.membership_updated_at
          .slice(0, -6)
          .split(".");
        const grant = deriveAgentRunGrant(
          {
            companyId: run.companyId,
            userId: run.userId,
            access: "membership",
            membership: {
              companyId: member.company_id,
              userId: member.actor_id,
              id: member.membership_id,
              updatedAt: seconds + "." + fraction.padEnd(6, "0") + "Z",
              role: member.role,
              workspace_scopes: member.workspace_scopes,
            },
          },
          run,
        );
        if (!grant) throw new AgentRouteDenied();
      };

      const scope = {
        p_company_id: run.companyId,
        p_actor_id: run.userId,
        p_membership_id: run.membershipId,
        p_membership_updated_at: run.membershipUpdatedAt,
        p_workspace_scope: run.workspace,
        p_task: run.task,
      };
      const rpc = async (
        procedure: "create_agent_run" | "read_agent_run",
        binding: { p_request_id: string } | { p_run_id: string },
      ) => {
        checkExpiry();
        const [row] = receipt.parse(
          await lookup(
            new URL("/rest/v1/rpc/" + procedure, origin),
            anon,
            accessToken,
            signal,
            { ...scope, ...binding },
          ),
        );
        checkExpiry();
        if (
          row.run_id !== runId ||
          row.workspace_scope !== run.workspace ||
          row.task !== run.task
        ) {
          throw new AgentRouteDenied();
        }
        return row;
      };
      const read = () => rpc("read_agent_run", { p_run_id: runId });

      await reauthorize();
      const registered = await read();
      if (registered.status !== "queued" && registered.status !== "running")
        throw new AgentRouteDenied();

      // T07 read proves the supplied run exists. Its idempotent registration
      // replay independently ties the broker's exact request UUID to that run.
      const replay = await rpc("create_agent_run", { p_request_id: requestId });
      if (
        replay.created_at !== registered.created_at ||
        (replay.status !== "queued" && replay.status !== "running") ||
        (registered.status === "running" && replay.status === "queued")
      ) {
        throw new AgentRouteDenied();
      }

      return async (expected: "running" | "succeeded") => {
        await reauthorize();
        const current = await read();
        if (
          current.created_at !== registered.created_at ||
          current.status !== expected
        ) {
          throw new AgentRouteDenied();
        }
      };
    },
  };
}
