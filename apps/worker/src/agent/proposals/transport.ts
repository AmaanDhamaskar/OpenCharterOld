import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { parseEquityRpcOrigin } from "../../equity-rpc-transport.ts";
import { decodeIntegerRpcJson } from "../journal/rpc-json.ts";
import { createJournalTransport } from "../journal/transport.ts";
import { assertAgentRpcPrivacy } from "../rpc-privacy.ts";

const limit = 2048;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

type Activity = {
  signal: AbortSignal;
  check: () => void;
};

export class ClosureRpcRefusal extends Error {
  readonly code: "denied" | "conflict";

  constructor(code: "denied" | "conflict") {
    super("Closure proposal RPC refused the request.");
    this.code = code;
  }
}

async function readJson(response: IncomingMessage) {
  const header = (name: string) => response.headersDistinct[name]?.join(",");
  const encoding = header("content-encoding")?.toLowerCase();
  const length = header("content-length");
  const transfer = header("transfer-encoding")?.toLowerCase();
  const range = header("content-range");
  const preference = header("preference-applied");
  if (
    response.statusCode !== 200 ||
    !jsonType.test(header("content-type") ?? "") ||
    (encoding !== undefined && encoding !== "identity") ||
    (transfer !== undefined &&
      (transfer !== "chunked" || length !== undefined)) ||
    (length !== undefined &&
      (!/^\d+$/u.test(length) || Number(length) > limit)) ||
    (range !== undefined && range !== "0-0/*" && range !== "0-0/1") ||
    (preference !== undefined && preference.trim() !== "tx=commit") ||
    header("trailer") !== undefined
  ) {
    throw new Error();
  }

  const bytes = Buffer.alloc(limit);
  let size = 0;
  for await (const chunk of response) {
    const data: Buffer = chunk;
    if (size + data.byteLength > limit) throw new Error();
    data.copy(bytes, size);
    size += data.byteLength;
  }
  if (
    !response.complete ||
    response.rawTrailers.length > 0 ||
    (length !== undefined && size !== Number(length))
  ) {
    throw new Error();
  }
  return decodeIntegerRpcJson(utf8.decode(bytes.subarray(0, size)));
}

export function createClosureTransport(env: NodeJS.ProcessEnv) {
  // Reuse the journal's configuration and Auth identity checks.
  const journal = createJournalTransport(env);
  const origin = parseEquityRpcOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const publicKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!journal || !origin || !publicKey || !service) return null;

  const send = async (
    procedure: "read_agent_run" | "propose_obligation_closure",
    credential: string,
    key: string,
    args: object,
    activity: Activity,
  ) => {
    const url = new URL(`/rest/v1/rpc/${procedure}`, origin);
    const body = JSON.stringify(args);
    const length = Buffer.byteLength(body);
    if (length > limit || body.includes(service) || body.includes(publicKey)) {
      throw new Error();
    }
    const request = url.protocol === "https:" ? requestHttps : requestHttp;
    activity.check();
    assertAgentRpcPrivacy();
    const outgoing = request(url, {
      method: "POST",
      agent: false,
      rejectUnauthorized: true,
      signal: activity.signal,
      headers: {
        Authorization: `Bearer ${credential}`,
        apikey: key,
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
      if ([401, 403, 404].includes(response.statusCode ?? 0)) {
        throw new ClosureRpcRefusal("denied");
      }
      if (response.statusCode === 409) throw new ClosureRpcRefusal("conflict");
      return await readJson(response);
    } finally {
      response?.destroy();
      if (!outgoing.writableFinished) outgoing.destroy();
    }
  };

  return {
    verifyUser: journal.verifyUser,
    readRun(token: string, args: object, activity: Activity) {
      return send("read_agent_run", token, publicKey, args, activity);
    },
    propose(args: object, activity: Activity) {
      return send(
        "propose_obligation_closure",
        service,
        service,
        args,
        activity,
      );
    },
  };
}
