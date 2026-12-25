import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import type { SweepAdapters } from "@opencharter/agent";
import { parseEquityRpcOrigin } from "../../equity-rpc-transport.ts";
import { isServiceCredential } from "../../holder-replay/transport.ts";
import { decodeIntegerRpcJson } from "../journal/rpc-json.ts";
import { assertAgentRpcPrivacy } from "../rpc-privacy.ts";

const procedures = {
  preview: "check_sweep_finding",
  file: "file_sweep_finding",
  readReceipt: "read_sweep_finding_receipt",
} as const;

type Coordinates = Parameters<SweepAdapters["preview"]>[0];
type FindingCall = {
  p_company_id: string;
  p_run_id: string;
  p_job_id: string;
  p_lease_token: string;
  p_fact: Coordinates;
};
export type SweepFindingCall =
  | { operation: "preview"; args: FindingCall }
  | {
      operation: "file" | "readReceipt";
      args: FindingCall & { p_filing_id: string };
    };

// T32 permits 16 KiB of coordinates, plus the binding and filing ID.
const requestLimit = 17 * 1024;
const responseLimit = 8 * 1024;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

async function readReply(response: IncomingMessage) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const preference = header("preference-applied");
  const length = header("content-length");
  const transfer = header("transfer-encoding")?.toLowerCase();
  const range = header("content-range");
  if (
    response.statusCode !== 200 ||
    !jsonType.test(header("content-type") ?? "") ||
    (header("content-encoding") ?? "identity").toLowerCase() !== "identity" ||
    (preference !== undefined && preference.trim() !== "tx=commit") ||
    (range !== undefined && range !== "0-0/*" && range !== "0-0/1") ||
    (transfer !== undefined &&
      (transfer !== "chunked" || length !== undefined)) ||
    (length !== undefined &&
      (!/^\d+$/u.test(length) || Number(length) > responseLimit)) ||
    header("trailer") !== undefined ||
    header("location") !== undefined
  ) {
    throw new Error();
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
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
  return utf8.decode(Buffer.concat(chunks, size));
}

export function createSweepFindingRpc(env: NodeJS.ProcessEnv) {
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

  const send = origin.protocol === "https:" ? requestHttps : requestHttp;
  const publicKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return async (
    { operation, args }: SweepFindingCall,
    ownerSignal: AbortSignal,
  ) => {
    const body = JSON.stringify(args);
    const length = Buffer.byteLength(body);
    const fact = JSON.stringify(args.p_fact);
    const privateValues = [credential, args.p_lease_token];
    if (publicKey) privateValues.push(publicKey);
    if (
      length > requestLimit ||
      privateValues.some((value) => fact.includes(value))
    ) {
      throw new Error();
    }

    const signal = AbortSignal.any([ownerSignal, AbortSignal.timeout(10_000)]);
    signal.throwIfAborted();
    // A separate request and connection are required to confirm a filing.
    assertAgentRpcPrivacy();
    const outgoing = send(
      new URL(`/rest/v1/rpc/${procedures[operation]}`, origin),
      {
        method: "POST",
        agent: false,
        rejectUnauthorized: true,
        signal,
        headers: {
          Authorization: `Bearer ${credential}`,
          apikey: credential,
          Accept: "application/json",
          "Accept-Encoding": "identity",
          "Cache-Control": "no-store, no-cache",
          "Content-Length": length,
          "Content-Type": "application/json",
          Prefer: "tx=commit",
        },
      },
    );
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
      const reply = await readReply(response);
      signal.throwIfAborted();
      const value = decodeIntegerRpcJson(reply);
      const decoded = JSON.stringify(value);
      if (privateValues.some((secret) => decoded.includes(secret))) {
        throw new Error();
      }
      return value;
    } finally {
      response?.destroy();
      if (!outgoing.writableFinished) outgoing.destroy();
    }
  };
}
