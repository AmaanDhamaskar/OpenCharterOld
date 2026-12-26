import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { z } from "zod";
import { parseEquityRpcOrigin } from "../../equity-rpc-transport.ts";
import { isServiceCredential } from "../../holder-replay/transport.ts";
import {
  decodeIntegerRpcJson,
  decodeKeyRpcJson,
  decodeSweepRpcJson,
  decodeUniqueJson,
} from "../journal/rpc-json.ts";
import { maxCiphertextChars, type claimsSchema } from "../journal/schema.ts";
import {
  keyResponseLimit,
  readRows,
  rowOverheadBytes,
} from "../journal/transport.ts";
import type { WrappedCompanyKey } from "@opencharter/signing";
import type { DecisionOutcome } from "./decision-lineage.ts";
import type { JobJournalOperation } from "./job-journal.ts";
import type { SweepBudgetOperation } from "./sweep-budget.ts";
import {
  factItemByteLimit,
  sweepPageLimitExceeded,
  type SweepFactCall,
} from "./sweep-facts-schema.ts";
import { assertAgentRpcPrivacy } from "../rpc-privacy.ts";

const paths = {
  acquire: "/rest/v1/rpc/acquire_agent_invocation",
  verify: "/rest/v1/rpc/verify_agent_invocation_timed",
  verifyJobClaim: "/rest/v1/rpc/verify_agent_job_claim",
  release: "/rest/v1/rpc/release_agent_invocation",
  finish: "/rest/v1/rpc/finish_agent_invocation",
  readDecisionLineage: "/rest/v1/rpc/read_agent_decision_lineage",
  settleDecision: "/rest/v1/rpc/settle_agent_decision_job",
  append: "/rest/v1/rpc/append_agent_job_event",
  manifest: "/rest/v1/rpc/read_agent_job_manifest",
  read: "/rest/v1/rpc/read_agent_job_events",
  journalKey: "/rest/v1/rpc/resolve_agent_job_journal_key",
  readSweepFacts: "/rest/v1/rpc/read_sweep_facts",
  readSweepReview: "/rest/v1/rpc/read_sweep_instrument_review",
  reserveSweep: "/rest/v1/rpc/reserve_sweep_model_call",
  settleSweep: "/rest/v1/rpc/settle_sweep_model_call",
} as const;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const limit = 1024;
// T57 caps the item JSON at 12 MiB. Allow room for its binding and targets.
const sweepFactLimit = factItemByteLimit + 4096;
const sweepFactLimitError = z.strictObject({
  code: z.literal("54000"),
  details: z.null(),
  hint: z.null(),
  message: z.literal("Sweep fact limit exceeded"),
});
const sweepReviewLimit = 12 * 1024 * 1024;

const missingJournalKey = z.strictObject({
  code: z.literal("P0002"),
  details: z.null(),
  hint: z.null(),
  message: z.literal("Agent journal key unavailable"),
});

type InvocationArgs = {
  p_company_id: string;
  p_run_id: string;
  p_fence: string;
} & (
  | { p_verified_claims: Omit<z.output<typeof claimsSchema>, "exp"> }
  | { p_job_id: string; p_lease_token: string }
);

type OwnerArgs = InvocationArgs & { p_invocation_id: string };
export type RunStatus = "succeeded" | "failed" | "cancelled";

type InvocationCall =
  | { operation: "acquire"; args: InvocationArgs }
  | { operation: "verify" | "release"; args: OwnerArgs }
  | { operation: "finish"; args: OwnerArgs & { p_status: RunStatus } };

type JobBindingArgs = {
  p_company_id: string;
  p_run_id: string;
  p_job_id: string;
  p_lease_token: string;
  p_invocation_id: string;
  p_fence: string;
};

type BoundSweepFactCall = {
  operation: SweepFactCall["operation"];
  args: JobBindingArgs & SweepFactCall["args"];
};

type SweepBudgetCall = {
  operation: SweepBudgetOperation["operation"];
  args: JobBindingArgs & SweepBudgetOperation["args"];
};

type DecisionArgs = JobBindingArgs & {
  p_action_id: string;
  p_decision_id: string;
};

type DecisionCall =
  | { operation: "readDecisionLineage"; args: DecisionArgs }
  | {
      operation: "settleDecision";
      args: DecisionArgs & { p_outcome: DecisionOutcome };
    };

type SweepCall = SweepBudgetCall | BoundSweepFactCall;
type JobClaimCall = {
  operation: "verifyJobClaim";
  args: {
    p_company_id: string;
    p_run_id: string;
    p_job_id: string;
    p_lease_token: string;
    p_kind: string;
    p_decision_id: string | null;
    p_attempt: number;
    p_lease_expires_at: string;
  };
};
type ScalarCall = InvocationCall | DecisionCall | SweepCall | JobClaimCall;

type JournalKeyCall = {
  operation: "journalKey";
  args: JobBindingArgs & {
    p_action_id: string | null;
    p_decision_id: string | null;
    p_wrapped_key?: WrappedCompanyKey;
  };
};

type JobJournalCall = {
  operation: JobJournalOperation["operation"];
  args: JobBindingArgs & {
    p_action_id: string | null;
    p_decision_id: string | null;
  } & JobJournalOperation["args"];
  maxRows: number;
  ciphertextAllowance?: number;
};

async function readResponse(
  response: IncomingMessage,
  empty: boolean,
  responseLimit: number,
  decode: (source: string) => unknown,
  status = empty ? 204 : 200,
) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const preference = header("preference-applied");
  const transfer = header("transfer-encoding")?.toLowerCase();
  const length = header("content-length");
  const contentRange = header("content-range");
  if (
    response.statusCode !== status ||
    (preference !== undefined && preference.trim() !== "tx=commit") ||
    (header("content-encoding") ?? "identity").toLowerCase() !== "identity" ||
    header("trailer") !== undefined ||
    header("location") !== undefined ||
    (contentRange !== undefined &&
      contentRange !== "0-0/*" &&
      contentRange !== "0-0/1" &&
      !(empty && contentRange === "*/*")) ||
    (empty
      ? header("content-type") !== undefined ||
        length !== undefined ||
        transfer !== undefined
      : !jsonType.test(header("content-type") ?? "") ||
        (transfer !== undefined &&
          (transfer !== "chunked" || length !== undefined)) ||
        (length !== undefined &&
          (!/^\d+$/u.test(length) || Number(length) > responseLimit)))
  ) {
    throw new Error();
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    const bytes: Buffer = chunk;
    size += bytes.byteLength;
    if (empty || size > responseLimit) throw new Error();
    chunks.push(bytes);
  }
  if (
    !response.complete ||
    response.rawTrailers.length > 0 ||
    (length !== undefined && size !== Number(length))
  ) {
    throw new Error();
  }
  if (!empty) return decode(utf8.decode(Buffer.concat(chunks, size)));
}

export function createInvocationTransport(env: NodeJS.ProcessEnv) {
  const gateway = env.NEXT_PUBLIC_SUPABASE_URL;
  const origin = parseEquityRpcOrigin(gateway);
  const credential = env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    !origin ||
    env.AGENT_INVOCATION_COMMIT_ONLY_GATEWAY !== gateway ||
    !credential ||
    !isServiceCredential(credential) ||
    origin.origin.toLowerCase().includes(credential.toLowerCase())
  ) {
    return null;
  }

  const endpoint = origin.origin;
  const service = credential;
  const send = origin.protocol === "https:" ? requestHttps : requestHttp;
  function post(
    call: ScalarCall,
    signal: AbortSignal,
    check: () => void,
  ): Promise<unknown>;
  function post(
    call: JobJournalCall,
    signal: AbortSignal,
    check: () => void,
  ): ReturnType<typeof readRows>;
  function post(
    call: JournalKeyCall,
    signal: AbortSignal,
    check: () => void,
  ): Promise<Awaited<ReturnType<typeof readRows>> | null>;
  async function post(
    call: ScalarCall | JobJournalCall | JournalKeyCall,
    signal: AbortSignal,
    check: () => void,
  ) {
    const { operation, args } = call;
    const body = JSON.stringify(args);
    const length = Buffer.byteLength(body);
    const requestLimit =
      operation === "append" ? maxCiphertextChars + rowOverheadBytes : limit;
    if (length > requestLimit || body.includes(service)) throw new Error();

    check();
    // Each request uses its own connection and bypasses redirects and retries.
    assertAgentRpcPrivacy();
    const outgoing = send(new URL(paths[operation], endpoint), {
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
        "Content-Type": "application/json",
        "Content-Length": length,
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
      if (call.operation === "journalKey") {
        if (response.headersDistinct.location) throw new Error();
        if (response.statusCode === 500 && !call.args.p_wrapped_key) {
          await readResponse(
            response,
            false,
            limit,
            (source) => missingJournalKey.parse(decodeUniqueJson(source)),
            500,
          );
          return null;
        }
        return await readRows(response, keyResponseLimit, decodeKeyRpcJson);
      }
      if ("maxRows" in call) {
        if (response.headersDistinct.location) throw new Error();
        const pageCiphertextLimit = call.maxRows * maxCiphertextChars;
        const responseLimit = {
          read:
            Math.min(
              call.ciphertextAllowance ?? pageCiphertextLimit,
              pageCiphertextLimit,
            ) +
            call.maxRows * rowOverheadBytes,
          manifest: rowOverheadBytes + call.maxRows * 128,
          append: rowOverheadBytes,
        }[call.operation];
        return await readRows(response, responseLimit);
      }
      const facts = operation === "readSweepFacts";
      if (facts && response.statusCode === 500) {
        await readResponse(
          response,
          false,
          limit,
          (source) => sweepFactLimitError.parse(decodeUniqueJson(source)),
          500,
        );
        return sweepPageLimitExceeded;
      }
      if (facts || operation === "readSweepReview") {
        return await readResponse(
          response,
          false,
          facts ? sweepFactLimit : sweepReviewLimit,
          (source) => decodeSweepRpcJson(source, facts),
        );
      }
      return await readResponse(
        response,
        operation === "release" ||
          operation === "finish" ||
          operation === "settleDecision",
        operation === "readDecisionLineage" ? 4096 : limit,
        operation === "reserveSweep" ||
          operation === "settleSweep" ||
          operation === "readDecisionLineage"
          ? decodeIntegerRpcJson
          : decodeUniqueJson,
      );
    } finally {
      response?.destroy();
      if (!outgoing.writableFinished) outgoing.destroy();
    }
  }
  return post;
}
