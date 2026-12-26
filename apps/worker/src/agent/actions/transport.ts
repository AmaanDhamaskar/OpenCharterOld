import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { parseEquityRpcOrigin } from "../../equity-rpc-transport.ts";
import { isServiceCredential } from "../../holder-replay/transport.ts";
import { decodeIntegerRpcJson } from "../journal/rpc-json.ts";
import { assertAgentRpcPrivacy } from "../rpc-privacy.ts";

const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const responseLimit = 4096;
const defaultTimeoutMs = 10_000;
const paths = {
  resolve: "/rest/v1/rpc/resolve_agent_action_job",
  execute: "/rest/v1/rpc/execute_agent_action_job",
} as const;

type LeaseArgs = {
  p_company_id: string;
  p_run_id: string;
  p_job_id: string;
  p_lease_token: string;
};

type ExecutionArgs = LeaseArgs & {
  p_action_id: string;
  p_decision_id: string;
};

async function readResponse(response: IncomingMessage, signal: AbortSignal) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const length = header("content-length");
  const transfer = header("transfer-encoding")?.toLowerCase();
  const preference = header("preference-applied");
  if (
    response.statusCode !== 200 ||
    !jsonType.test(header("content-type") ?? "") ||
    (header("content-encoding") ?? "identity").toLowerCase() !== "identity" ||
    (transfer !== undefined &&
      (transfer !== "chunked" || length !== undefined)) ||
    (length !== undefined &&
      (!/^\d+$/u.test(length) || Number(length) > responseLimit)) ||
    (preference !== undefined && preference.trim() !== "tx=commit") ||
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
    if (size > responseLimit) throw new Error();
    chunks.push(bytes);
  }
  if (
    !response.complete ||
    response.rawTrailers.length > 0 ||
    (length !== undefined && size !== Number(length))
  ) {
    throw new Error();
  }
  return decodeIntegerRpcJson(utf8.decode(Buffer.concat(chunks, size)));
}

export function createActionTransport(
  env: NodeJS.ProcessEnv,
  timeoutMs = defaultTimeoutMs,
) {
  const origin = parseEquityRpcOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const credential = env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    !origin ||
    !credential ||
    !isServiceCredential(credential) ||
    origin.origin.toLowerCase().includes(credential.toLowerCase()) ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > defaultTimeoutMs
  ) {
    return null;
  }

  const endpoint = origin.origin;
  const send = origin.protocol === "https:" ? requestHttps : requestHttp;
  const post = async (
    operation: keyof typeof paths,
    args: LeaseArgs | ExecutionArgs,
    parentSignal?: AbortSignal,
  ) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, timeout])
      : timeout;
    const deadline = performance.now() + timeoutMs;
    signal.throwIfAborted();
    const body = JSON.stringify(args);
    assertAgentRpcPrivacy();
    const outgoing = send(new URL(paths[operation], endpoint), {
      method: "POST",
      agent: false,
      rejectUnauthorized: true,
      signal,
      headers: {
        Authorization: "Bearer " + credential,
        apikey: credential,
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store, no-cache",
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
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
      const data = await readResponse(response, signal);
      signal.throwIfAborted();
      if (performance.now() >= deadline) throw new Error();
      return data;
    } finally {
      response?.destroy();
      if (!outgoing.writableFinished) outgoing.destroy();
    }
  };

  return {
    resolve(args: LeaseArgs, signal?: AbortSignal) {
      return post("resolve", args, signal);
    },
    execute(args: ExecutionArgs, signal?: AbortSignal) {
      return post("execute", args, signal);
    },
  };
}
