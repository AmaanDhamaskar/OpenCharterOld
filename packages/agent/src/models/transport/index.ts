import { hasUnsafeAgentNetworkDiagnostics } from "@opencharter/core/server/agent-network-diagnostics";
import { Agent, request } from "node:https";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { checkServerIdentity } from "node:tls";
import { readModelCredential } from "../settings/index.ts";
import type { EnabledModelSettings, ModelTask } from "../settings/index.ts";
import {
  hostname,
  isPublicAddress,
  providerDestination,
  resolveAddresses,
} from "./destination.ts";
import { decodeProviderJson } from "./json.ts";

const maxRequestBytes = 1024 * 1024;
const maxResponseBytes = 4 * 1024 * 1024;
const deadlineMs = 30_000;

type ErrorCode =
  | "invalid_destination"
  | "dns_failed"
  | "address_denied"
  | "request_too_large"
  | "response_too_large"
  | "redirect_denied"
  | "provider_status"
  | "encoding_denied"
  | "invalid_json"
  | "transport_failed"
  | "timeout"
  | "aborted";

type JsonResult = { ok: true; value: unknown } | { ok: false; code: ErrorCode };

class TransportFailure extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

function authenticationHeaders(
  provider: EnabledModelSettings["routes"][ModelTask]["provider"],
  credential: string,
): Record<string, string> {
  switch (provider) {
    case "anthropic":
      return { "x-api-key": credential, "anthropic-version": "2023-06-01" };
    case "google":
      return { "x-goog-api-key": credential };
    default:
      return { authorization: "Bearer " + credential };
  }
}

async function readResponse(
  response: IncomingMessage,
  googleResponse: boolean,
): Promise<unknown> {
  const status = response.statusCode ?? 0;
  const encoding = response.headers["content-encoding"];
  let failure: ErrorCode | undefined;
  if (status >= 300 && status < 400) {
    failure = "redirect_denied";
  } else if (status < 200 || status >= 300) {
    failure = "provider_status";
  } else if (encoding !== undefined && encoding.toLowerCase() !== "identity") {
    failure = "encoding_denied";
  } else if (Number(response.headers["content-length"]) > maxResponseBytes) {
    failure = "response_too_large";
  }
  if (failure) {
    response.destroy();
    throw new TransportFailure(failure);
  }

  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > maxResponseBytes) {
      throw new TransportFailure("response_too_large");
    }
    chunks.push(chunk);
  }
  if (!response.complete) throw new TransportFailure("transport_failed");

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks, bytes),
    );
    return decodeProviderJson(text, googleResponse);
  } catch {
    throw new TransportFailure("invalid_json");
  }
}

async function post(
  url: URL,
  address: string,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
  googleResponse: boolean,
): Promise<unknown> {
  const name = hostname(url);
  // An explicit, disposable agent does not inherit Node's global proxy agent,
  // sockets or TLS sessions. Connecting to the literal skips another lookup.
  const agent = new Agent({ keepAlive: false, maxCachedSessions: 0 });
  try {
    return await new Promise((resolve, reject) => {
      let receivedResponse = false;
      const outgoing = request(
        {
          agent,
          hostname: address,
          port: url.port || 443,
          path: url.pathname,
          method: "POST",
          headers: { ...headers, host: url.host },
          servername: isIP(name) ? "" : name,
          rejectUnauthorized: true,
          checkServerIdentity: (_server, cert) =>
            checkServerIdentity(name, cert),
          maxHeaderSize: 16 * 1024,
          signal,
        },
        (response) => {
          receivedResponse = true;
          void readResponse(response, googleResponse).then(resolve, reject);
        },
      );
      outgoing.once("error", reject);
      outgoing.once("close", () => {
        if (!receivedResponse) reject(new TransportFailure("transport_failed"));
      });
      outgoing.once("information", () => {
        outgoing.destroy();
        reject(new TransportFailure("provider_status"));
      });
      outgoing.end(body);
    });
  } finally {
    agent.destroy();
  }
}

export async function requestModelJson(
  settings: EnabledModelSettings,
  task: ModelTask,
  body: string,
  cancellation?: AbortSignal,
): Promise<JsonResult> {
  const deadline = performance.now() + deadlineMs;
  const controller = new AbortController();
  let stopped: "aborted" | "timeout" | undefined;
  function stop(code: "aborted" | "timeout") {
    if (stopped) return;
    stopped = code;
    controller.abort();
  }
  function checkDeadline() {
    if (cancellation?.aborted) stop("aborted");
    if (performance.now() >= deadline) stop("timeout");
    controller.signal.throwIfAborted();
  }
  const cancel = () => stop("aborted");
  const timer = setTimeout(() => stop("timeout"), deadlineMs);
  cancellation?.addEventListener("abort", cancel, { once: true });

  try {
    checkDeadline();
    if (hasUnsafeAgentNetworkDiagnostics())
      throw new TransportFailure("transport_failed");

    if (body.length > maxRequestBytes) {
      throw new TransportFailure("request_too_large");
    }
    const bytes = Buffer.byteLength(body);
    if (bytes > maxRequestBytes) {
      throw new TransportFailure("request_too_large");
    }
    let credential: string;
    try {
      credential = readModelCredential(settings, task);
    } catch {
      throw new TransportFailure("invalid_destination");
    }
    const route = settings.routes[task];
    const destination = providerDestination(route);
    if (!destination) throw new TransportFailure("invalid_destination");

    let addresses: string[];
    try {
      addresses = await resolveAddresses(
        hostname(destination),
        controller.signal,
      );
    } catch {
      throw new TransportFailure("dns_failed");
    }
    checkDeadline();
    const [address] = addresses;
    if (!address) throw new TransportFailure("dns_failed");
    if (!addresses.every(isPublicAddress)) {
      throw new TransportFailure("address_denied");
    }

    checkDeadline();
    if (hasUnsafeAgentNetworkDiagnostics())
      throw new TransportFailure("transport_failed");

    const value = await post(
      destination,
      address,
      {
        ...authenticationHeaders(route.provider, credential),
        accept: "application/json",
        "accept-encoding": "identity",
        "content-type": "application/json",
        "content-length": String(bytes),
      },
      body,
      controller.signal,
      route.provider === "google",
    );
    checkDeadline();
    return { ok: true, value };
  } catch (error) {
    if (performance.now() >= deadline) stop("timeout");
    const fallback =
      error instanceof TransportFailure ? error.code : "transport_failed";
    return { ok: false, code: stopped ?? fallback };
  } finally {
    clearTimeout(timer);
    cancellation?.removeEventListener("abort", cancel);
  }
}
