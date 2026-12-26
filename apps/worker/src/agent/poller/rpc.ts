import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { z } from "zod";
import { parseEquityRpcOrigin } from "../../equity-rpc-transport.ts";
import { isServiceCredential } from "../../holder-replay/transport.ts";
import type { agentJobClaimSchema } from "../invocations/index.ts";
import { decodeIntegerRpcJson } from "../journal/rpc-json.ts";
import { assertAgentRpcPrivacy } from "../rpc-privacy.ts";

export type AgentJobClaim = Readonly<z.output<typeof agentJobClaimSchema>>;
export type QueueOutcome = "retry" | "fail";

const procedures = {
  claim: "claim_agent_job",
  verify: "verify_agent_job_claim",
  finish: "finish_agent_job",
} as const;

const replyLimit = 1024;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const timestamp = z.iso.datetime({ offset: true });
const settlementSchema = z.strictObject({
  job_id: z.uuid(),
  attempt: z.int().min(1).max(4),
  status: z.enum(["queued", "failed"]),
  available_at: timestamp.nullable(),
  finished_at: timestamp.nullable(),
  terminal_code: z.enum(["attempts_exhausted", "worker_failed"]).nullable(),
});

async function readReply(response: IncomingMessage) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const length = header("content-length");
  const transfer = header("transfer-encoding")?.toLowerCase();
  const preference = header("preference-applied");
  if (
    response.statusCode !== 200 ||
    !jsonType.test(header("content-type") ?? "") ||
    (header("content-encoding") ?? "identity").toLowerCase() !== "identity" ||
    (preference !== undefined && preference.trim() !== "tx=commit") ||
    header("location") !== undefined ||
    header("trailer") !== undefined ||
    (transfer !== undefined &&
      (transfer !== "chunked" || length !== undefined)) ||
    (length !== undefined &&
      (!/^\d+$/u.test(length) || Number(length) > replyLimit))
  ) {
    throw new Error();
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    const bytes: Buffer = chunk;
    size += bytes.byteLength;
    if (size > replyLimit) throw new Error();
    chunks.push(bytes);
  }
  if (
    !response.complete ||
    response.rawTrailers.length ||
    (length !== undefined && size !== Number(length))
  ) {
    throw new Error();
  }
  return decodeIntegerRpcJson(utf8.decode(Buffer.concat(chunks, size)));
}

export function createAgentQueue(env: NodeJS.ProcessEnv, companyId: string) {
  const gateway = env.NEXT_PUBLIC_SUPABASE_URL;
  const origin = parseEquityRpcOrigin(gateway);
  const credential = env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    !origin ||
    gateway !== env.AGENT_INVOCATION_COMMIT_ONLY_GATEWAY ||
    !credential ||
    !isServiceCredential(credential) ||
    origin.origin.toLowerCase().includes(credential.toLowerCase())
  ) {
    return null;
  }

  const endpoint = origin.origin;
  const service = credential;
  const send = origin.protocol === "https:" ? requestHttps : requestHttp;
  async function post(
    operation: keyof typeof procedures,
    args: Record<string, string | number | null>,
    parent: AbortSignal,
  ): Promise<unknown> {
    const signal = AbortSignal.any([parent, AbortSignal.timeout(10_000)]);
    signal.throwIfAborted();
    const body = JSON.stringify({ ...args, p_company_id: companyId });
    const url = new URL("/rest/v1/rpc/" + procedures[operation], endpoint);
    assertAgentRpcPrivacy();
    const outgoing = send(url, {
      method: "POST",
      agent: false,
      rejectUnauthorized: true,
      signal,
      headers: {
        Authorization: "Bearer " + service,
        apikey: service,
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store, no-cache",
        "Content-Length": Buffer.byteLength(body),
        "Content-Type": "application/json",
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
      const result = await readReply(response);
      signal.throwIfAborted();
      return result;
    } finally {
      response?.destroy();
      if (!outgoing.writableFinished) outgoing.destroy();
    }
  }

  return {
    claim: (signal: AbortSignal) => post("claim", {}, signal),
    async finish(
      claim: AgentJobClaim,
      outcome: QueueOutcome,
      signal: AbortSignal,
      check: () => void,
    ) {
      if (claim.company_id !== companyId) throw new Error();
      const binding = {
        p_run_id: claim.run_id,
        p_job_id: claim.job_id,
        p_lease_token: claim.lease_token,
      };
      check();
      const verified = await post(
        "verify",
        {
          ...binding,
          p_kind: claim.kind,
          p_decision_id: claim.decision_id,
          p_attempt: claim.attempt,
          p_lease_expires_at: claim.lease_expires_at,
        },
        signal,
      );
      if (verified !== true) throw new Error();
      check();
      const finishArgs = { ...binding, p_outcome: outcome };
      const reply = await post("finish", finishArgs, signal);
      check();
      const receipt = settlementSchema.parse(reply);
      const retry = outcome === "retry" && claim.attempt < 4;
      const terminalCode =
        outcome === "retry" ? "attempts_exhausted" : "worker_failed";
      if (
        receipt.job_id !== claim.job_id ||
        receipt.attempt !== claim.attempt ||
        receipt.status !== (retry ? "queued" : "failed") ||
        (receipt.available_at !== null) !== retry ||
        (receipt.finished_at === null) !== retry ||
        receipt.terminal_code !== (retry ? null : terminalCode)
      ) {
        throw new Error();
      }
      return receipt.status;
    },
  };
}
