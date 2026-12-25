import { hasUnsafeAgentNetworkDiagnostics } from "@opencharter/core/server/agent-network-diagnostics";
import {
  request as requestHttp,
  type ClientRequest,
  type IncomingMessage,
} from "node:http";
import { request as requestHttps } from "node:https";
import { z } from "zod";

const bodyLimit = 12 * 1024 * 1024;
const errorBodyLimit = 64 * 1024;
const defaultTimeoutMs = 10_000;
const jsonType =
  /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const requestLimits = {
  ensure_vault_company_key: bodyLimit,
  create_vault_document: bodyLimit,
  append_vault_document_version: bodyLimit,
  read_vault_document_version: bodyLimit,
  edit_vault_document_metadata: bodyLimit,
  get_document_extraction_status: bodyLimit,
  read_document_extraction_derivative: bodyLimit,
  read_document_term_decisions: bodyLimit,
  list_document_search_candidates: bodyLimit,
  record_document_term_decision: bodyLimit,
  claim_document_extraction_job: bodyLimit,
  fail_document_extraction_job: bodyLimit,
  read_document_extraction_source: bodyLimit,
  complete_document_extraction_job: 33 * 1024 * 1024,
} as const;

const agentVaultReads = new Set<keyof typeof requestLimits>([
  "get_document_extraction_status",
  "read_document_extraction_derivative",
  "read_document_term_decisions",
]);

export type ServiceRpcError =
  | "inaccessible"
  | "denied"
  | "conflict"
  | "malformed"
  | "unavailable"
  | "serialization";

type RpcFailure = { ok: false; error: ServiceRpcError };
export type ServiceRpcResult<Data> = { ok: true; data: Data } | RpcFailure;

type RpcCall<Data> = {
  procedure: keyof typeof requestLimits;
  args: Readonly<Record<string, unknown> & { p_company_id: string }>;
  decode: (value: unknown) => z.ZodSafeParseResult<Data>;
  matches?: (data: Data) => boolean;
  canDispatch?: () => boolean;
  checkTransactionPreference?: boolean;
};

type ServiceRpcTransport = <Data>(
  parentSignal: AbortSignal,
  prepare: () => RpcCall<Data> | null,
) => Promise<ServiceRpcResult<Data>>;

function failure(error: ServiceRpcError): RpcFailure {
  return { ok: false, error };
}

function parseOrigin(value: string | undefined) {
  if (!value || value !== value.trim()) return null;
  const parts =
    /^(https?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::([0-9]+))?\/?$/i.exec(
      value,
    );
  if (!parts || (parts[1].toLowerCase() === "http" && parts[2] !== "127.0.0.1"))
    return null;
  if (parts[3] && Number(parts[3]) === 0) return null;
  return URL.parse(value);
}

function isServiceRoleJwt(value: string): boolean {
  if (value.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(value))
    return false;
  try {
    const segments = value.split(".");
    const [header, payload, signature] = segments.map((segment) =>
      Buffer.from(segment, "base64url"),
    );
    return (
      [header, payload, signature].every(
        (segment, index) => segment.toString("base64url") === segments[index],
      ) &&
      signature.byteLength === 32 &&
      z
        .object({ alg: z.literal("HS256") })
        .safeParse(JSON.parse(utf8.decode(header))).success &&
      z
        .object({ role: z.literal("service_role") })
        .safeParse(JSON.parse(utf8.decode(payload))).success
    );
  } catch {
    return false;
  }
}

function post(
  endpoint: URL,
  credential: string,
  body: string,
  length: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const request = endpoint.protocol === "https:" ? requestHttps : requestHttp;
  const outgoing = request(endpoint, {
    method: "POST",
    agent: false,
    rejectUnauthorized: true,
    signal,
  });
  const response = new Promise<IncomingMessage>((resolve, reject) => {
    outgoing.once("response", resolve);
    outgoing.once("error", reject);
    outgoing.once("upgrade", (_response, socket) => {
      socket.destroy();
      reject(new Error());
    });
    outgoing.setHeader("Authorization", `Bearer ${credential}`);
    outgoing.setHeader("apikey", credential);
    outgoing.setHeader("Content-Type", "application/json");
    outgoing.setHeader("Content-Length", length);
    outgoing.setHeader("Accept", "application/json");
    outgoing.setHeader("Accept-Encoding", "identity");
    outgoing.setHeader("Cache-Control", "no-store");
    outgoing.end(body);
  });
  return { outgoing, response };
}

async function readJson(
  response: IncomingMessage,
  limit: number,
  signal: AbortSignal,
): Promise<unknown> {
  const singleHeader = (name: string) =>
    response.headersDistinct[name]?.join(",");
  const encoding = singleHeader("content-encoding")?.toLowerCase();
  const transfer = singleHeader("transfer-encoding")?.toLowerCase();
  const length = singleHeader("content-length");
  if (
    !jsonType.test(singleHeader("content-type") ?? "") ||
    (encoding !== undefined && encoding !== "identity") ||
    (transfer !== undefined && transfer !== "chunked") ||
    (length !== undefined && (!/^\d+$/u.test(length) || Number(length) > limit))
  )
    throw new Error();

  let bytes = Buffer.alloc(Math.min(64 * 1024, Number(length ?? limit)));
  let size = 0;
  for await (const chunk of response) {
    signal.throwIfAborted();
    const data: Buffer = chunk;
    const nextSize = size + data.byteLength;
    if (nextSize > limit) throw new Error();
    if (nextSize > bytes.byteLength) {
      const larger = Buffer.alloc(
        Math.min(limit, Math.max(nextSize, bytes.byteLength * 2)),
      );
      bytes.copy(larger, 0, 0, size);
      bytes = larger;
    }
    data.copy(bytes, size);
    size = nextSize;
  }
  if (!response.complete || (length !== undefined && size !== Number(length)))
    throw new Error();
  return JSON.parse(utf8.decode(bytes.subarray(0, size)));
}

function databaseFailure(status: number, body: unknown): RpcFailure {
  const parsed = z.object({ code: z.string() }).safeParse(body);
  if (!parsed.success) return failure("unavailable");
  const { code } = parsed.data;
  if ((status === 400 || status === 404 || status === 500) && code === "P0002")
    return failure("inaccessible");
  if (status === 403 && code === "42501") return failure("denied");
  if (status === 409 && code === "23505") return failure("conflict");
  if (status === 400 && code === "22023") return failure("malformed");
  if (status === 500 && code === "40001") return failure("serialization");
  return failure("unavailable");
}

function containsCredential(value: unknown, credential: string): boolean {
  if (typeof value === "string") return value.includes(credential);
  if (typeof value !== "object" || value === null) return false;
  if (Array.isArray(value))
    return value.some((child: unknown) =>
      containsCredential(child, credential),
    );
  const properties = value as Record<string, unknown>;
  for (const key in properties) {
    if (
      Object.hasOwn(properties, key) &&
      (key.includes(credential) ||
        containsCredential(properties[key], credential))
    )
      return true;
  }
  return false;
}

// Only the scoped vault and extraction adapters construct RPC calls.
export function createServiceRpcTransport(
  env: NodeJS.ProcessEnv,
  timeoutMs = defaultTimeoutMs,
): ServiceRpcTransport | null {
  const origin = parseOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const credential = env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    !origin ||
    !credential ||
    !isServiceRoleJwt(credential) ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > defaultTimeoutMs ||
    origin.hostname.includes(credential.toLowerCase())
  )
    return null;

  return async (parentSignal, prepare) => {
    if (parentSignal.aborted) return failure("unavailable");

    const controller = new AbortController();
    const signal = AbortSignal.any([parentSignal, controller.signal]);
    const deadline = performance.now() + timeoutMs;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let outgoing: ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    try {
      let call: NonNullable<ReturnType<typeof prepare>>;
      let body: string;
      try {
        const prepared = prepare();
        if (!prepared || !Object.hasOwn(requestLimits, prepared.procedure))
          return failure("malformed");
        call = prepared;
        body = JSON.stringify({ __proto__: null, ...call.args });
        if (body.includes(credential)) return failure("malformed");
      } catch {
        return failure("malformed");
      }

      const length = Buffer.byteLength(body);
      if (length > requestLimits[call.procedure]) return failure("malformed");
      const endpoint = new URL(`/rest/v1/rpc/${call.procedure}`, origin);
      // The lease timer cannot fire while request preparation runs synchronously.
      if (performance.now() >= deadline || call.canDispatch?.() === false)
        return failure("unavailable");
      if (
        agentVaultReads.has(call.procedure) &&
        hasUnsafeAgentNetworkDiagnostics()
      ) {
        return failure("unavailable");
      }
      const pending = post(endpoint, credential, body, length, signal);
      outgoing = pending.outgoing;
      response = await pending.response;
      const status = response.statusCode ?? 0;
      if (![200, 400, 403, 404, 409, 500].includes(status))
        return failure("unavailable");
      if (status === 200 && call.checkTransactionPreference) {
        const applied = response.headersDistinct["preference-applied"];
        if (
          applied &&
          (applied.length !== 1 || applied[0].toLowerCase() !== "tx=commit")
        ) {
          return failure("unavailable");
        }
      }
      const value = await readJson(
        response,
        status === 200 ? bodyLimit : errorBodyLimit,
        signal,
      );
      signal.throwIfAborted();
      if (performance.now() >= deadline) return failure("unavailable");
      if (status !== 200) return databaseFailure(status, value);
      if (
        (call.checkTransactionPreference && response.rawTrailers.length > 0) ||
        containsCredential(value, credential)
      ) {
        return failure("unavailable");
      }

      const parsed = call.decode(value);
      if (
        !parsed.success ||
        containsCredential(parsed.data, credential) ||
        (call.matches && !call.matches(parsed.data)) ||
        signal.aborted ||
        performance.now() >= deadline
      )
        return failure("unavailable");
      return { ok: true, data: parsed.data };
    } catch {
      return failure("unavailable");
    } finally {
      // A complete response can arrive while the request still has queued writes.
      if (outgoing && !outgoing.writableFinished) outgoing.destroy();
      clearTimeout(timer);
      response?.destroy();
    }
  };
}
