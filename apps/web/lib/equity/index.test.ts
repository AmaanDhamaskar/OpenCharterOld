import {
  equitySubmissionSha256,
  equityWireLimits,
  type EquityCommand,
} from "@opencharter/core";
import { spawnSync } from "node:child_process";
import { EventEmitter, once } from "node:events";
import {
  connect as connectTcp,
  createServer,
  type Socket,
  type TcpNetConnectOpts,
} from "node:net";
import {
  connect as connectTls,
  createSecureContext,
  TLSSocket,
  type ConnectionOptions,
  type SecureContext,
} from "node:tls";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createSessionClient } from "../auth/supabase";
import { sendEquityCommand } from "./index";

vi.mock("server-only", () => ({}));
vi.mock("../auth/supabase", () => ({ createSessionClient: vi.fn() }));
vi.mock("node:net", async (original) => ({
  ...(await original<typeof import("node:net")>()),
  connect: vi.fn(),
}));
vi.mock("node:tls", async (original) => ({
  ...(await original<typeof import("node:tls")>()),
  connect: vi.fn(),
}));

const http = vi.mocked<(options: TcpNetConnectOpts) => Socket>(connectTcp);
const https = vi.mocked<(options: ConnectionOptions) => TLSSocket>(connectTls);
const DEFAULT_RESPONSE_HEADER_COUNT = 1_000;
const uuid = (last: string) => `00000000-0000-4000-8000-00000000000${last}`;
const identity = {
  company_id: uuid("1"),
  actor_id: uuid("2"),
  membership_id: uuid("3"),
  membership_updated_at: "2026-12-14T11:12:13.123456+00:00",
  expected_revision: "9007199254740993",
};
const execution = {
  ...identity,
  command: "execute_approved",
  intent: "post_native",
  request_id: uuid("4"),
  decision_id: uuid("5"),
  review_sha256: "a".repeat(64),
  batch_sha256: "b".repeat(64),
} as const satisfies EquityCommand;
const { command: operation, ...approved } = execution;
const confirmation = {
  command: operation,
  receipt: {
    ...approved,
    posting_id: uuid("6"),
    posted_at: identity.membership_updated_at,
    ledger_revision: "9007199254740994",
  },
};
const membership = {
  id: identity.membership_id,
  company_id: identity.company_id,
  user_id: identity.actor_id,
  updated_at: identity.membership_updated_at,
  role: "admin",
  workspace_scopes: [],
};
const getSession = vi.fn();
const getUser = vi.fn();
const companyHeader = vi.fn();
const membershipHeader = vi.fn();
const rpc = vi.fn();
const select = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();
const from = vi.fn();
let token: string;

function setMembership(data: unknown) {
  maybeSingle.mockReturnValue(
    Object.assign(Promise.resolve({ data, error: null }), {
      setHeader: membershipHeader,
    }),
  );
}

function setToken(
  expiry = Math.floor(Date.now() / 1000) + 600,
  additionalClaims: Record<string, unknown> = {},
) {
  const claims = Buffer.from(
    JSON.stringify({ role: "authenticated", exp: expiry, ...additionalClaims }),
  ).toString("base64url");
  token = `synthetic.${claims}.fixture`;
  getSession.mockResolvedValue({
    data: { session: { access_token: token } },
    error: null,
  });
}

function serve(
  body: string | Buffer | null = JSON.stringify(confirmation),
  options: {
    headers?: Record<string, string>;
    extraHeaders?: ReadonlyArray<readonly [string, string]>;
    transportError?: Error;
    status?: number;
    abruptClose?: boolean;
    holdOpen?: boolean;
    fragmented?: boolean;
    suffix?: Buffer;
  } = {},
) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...(body === null
      ? {}
      : { "content-length": String(Buffer.byteLength(body)) }),
    ...options.headers,
  };
  const head = Buffer.from(
    [
      `HTTP/1.1 ${options.status ?? 200} Fixture`,
      ...[...Object.entries(headers), ...(options.extraHeaders ?? [])].map(
        ([name, value]) => `${name}: ${value}`,
      ),
      "",
      "",
    ].join("\r\n"),
  );
  const frame = Buffer.concat([
    head,
    Buffer.from(body ?? ""),
    options.suffix ?? Buffer.alloc(0),
  ]);
  const socket = new EventEmitter();
  const destroy = vi.fn(() =>
    queueMicrotask(() => socket.emit("close", false)),
  );
  let notifySent: () => void;
  const sent = new Promise<void>((resolve) => {
    notifySent = resolve;
  });
  const emitBytes = (bytes: Buffer) => {
    if (!destroy.mock.calls.length) socket.emit("data", bytes);
  };
  const close = () => {
    if (destroy.mock.calls.length) return;
    if (!options.abruptClose) socket.emit("end");
    if (options.transportError) socket.emit("error", options.transportError);
    socket.emit("close", Boolean(options.transportError));
  };
  const write = vi.fn((data: string | Uint8Array) => {
    if (typeof data !== "string") {
      if (options.fragmented) {
        emitBytes(frame.subarray(0, head.length - 1));
        emitBytes(frame.subarray(head.length - 1, head.length + 3));
        emitBytes(frame.subarray(head.length + 3));
      } else {
        emitBytes(frame);
      }
      notifySent();
      if (!options.holdOpen) close();
    }
    return true;
  });
  const connection = Object.assign(socket, { write, destroy });
  http.mockImplementationOnce(() => {
    queueMicrotask(() => socket.emit("connect"));
    return connection as unknown as Socket;
  });
  return { write, destroy, sent, emitBytes, close };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:4210");
  vi.mocked(createSessionClient).mockResolvedValue({
    auth: { getUser, getSession },
    rpc,
    from,
  } as unknown as NonNullable<Awaited<ReturnType<typeof createSessionClient>>>);
  getUser.mockResolvedValue({
    data: { user: { id: identity.actor_id, is_anonymous: false } },
    error: null,
  });
  setToken();
  rpc.mockReturnValue(
    Object.assign(Promise.resolve({ data: identity.company_id, error: null }), {
      setHeader: companyHeader,
    }),
  );
  from.mockReturnValue({ select });
  select.mockReturnValue({ eq, maybeSingle });
  eq.mockReturnThis();
  setMembership(membership);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("posts the validated command once using the exact verified bearer and current grant", async () => {
  const { write } = serve(undefined, { fragmented: true });
  await expect(sendEquityCommand(execution)).resolves.toEqual(confirmation);
  const bearer = `Bearer ${token}`;
  expect(getUser.mock.calls).toEqual([[], [token]]);
  expect(companyHeader).toHaveBeenCalledExactlyOnceWith(
    "Authorization",
    bearer,
  );
  expect(membershipHeader).toHaveBeenCalledExactlyOnceWith(
    "Authorization",
    bearer,
  );
  expect(eq.mock.calls).toEqual([
    ["company_id", identity.company_id],
    ["user_id", identity.actor_id],
  ]);
  expect(http).toHaveBeenCalledExactlyOnceWith({
    host: "127.0.0.1",
    port: 4210,
  });
  expect(write).toHaveBeenCalledTimes(2);
  const body = write.mock.calls[1]?.[0].toString() ?? "";
  expect(JSON.parse(body)).toEqual(execution);
  expect(write).toHaveBeenNthCalledWith(
    1,
    [
      "POST /equity HTTP/1.1",
      "Host: 127.0.0.1:4210",
      `Authorization: ${bearer}`,
      "Content-Type: application/json",
      `Content-Length: ${Buffer.byteLength(body)}`,
      "Accept: application/json",
      "Accept-Encoding: identity",
      "Cache-Control: no-store",
      "Connection: close",
      "",
      "",
    ].join("\r\n"),
  );
  expect(https).not.toHaveBeenCalled();
});

describe("Equity HTTPS shutdown", () => {
  let context: SecureContext;
  let certificate: string;

  beforeAll(() => {
    // Keep the one-use private key in process memory, out of files and test diagnostics.
    const { status, stdout: pem } = spawnSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=worker.internal",
        "-addext",
        "subjectAltName=DNS:worker.internal",
        "-keyout",
        "-",
      ],
      { stdio: ["ignore", "pipe", "ignore"], timeout: 5_000 },
    );
    try {
      const certificateStart =
        pem?.indexOf("-----BEGIN CERTIFICATE-----") ?? -1;
      if (status !== 0 || certificateStart <= 0)
        throw new Error("Could not generate the loopback TLS fixture");
      certificate = pem.toString("ascii", certificateStart);
      context = createSecureContext({
        key: pem.subarray(0, certificateStart),
        cert: certificate,
      });
    } finally {
      pem?.fill(0);
    }
  });

  it.each([true, false])(
    "requires an authenticated shutdown (alert sent: %s)",
    async (clean) => {
      const { connect: realTcp } =
        await vi.importActual<typeof import("node:net")>("node:net");
      const { connect: realTls } =
        await vi.importActual<typeof import("node:tls")>("node:tls");
      http.mockImplementation((options) =>
        realTcp({ ...options, host: "127.0.0.1" }),
      );
      https.mockImplementation((options) =>
        realTls({ ...options, host: "127.0.0.1", ca: certificate }),
      );

      const peers = new Set<Socket>();
      const requestBodyLength = JSON.stringify(execution).length;
      const reply = JSON.stringify(confirmation);
      const frame = [
        "HTTP/1.1 200 OK",
        "Content-Type: application/json",
        "Cache-Control: no-store",
        "Connection: close",
        `Content-Length: ${Buffer.byteLength(reply)}`,
        "",
        reply,
      ].join("\r\n");
      let posts = 0;
      const server = createServer((raw) => {
        peers.add(raw);
        raw.once("close", () => peers.delete(raw));
        const peer = new TLSSocket(raw, {
          isServer: true,
          secureContext: context,
        });
        peer.on("error", () => peer.destroy());
        let request = "";
        peer.on("data", (chunk: Buffer) => {
          request += chunk.toString("utf8");
          const end = request.indexOf("\r\n\r\n");
          if (end === -1 || request.length < end + 4 + requestBodyLength)
            return;
          if (!request.startsWith("POST /equity HTTP/1.1\r\n")) {
            peer.destroy();
            return;
          }
          posts += 1;
          request = request.slice(end + 4 + requestBodyLength);
          if (clean) peer.end(frame);
          else peer.write(frame, () => raw.end());
        });
      });

      server.listen(0, "127.0.0.1");
      try {
        await once(server, "listening");
        const address = server.address();
        if (!address || typeof address === "string")
          throw new Error(
            "Expected a TCP address for the loopback TLS fixture",
          );
        vi.stubEnv(
          "VAULT_WORKER_ORIGIN",
          `https://worker.internal:${address.port}`,
        );
        const result = sendEquityCommand(execution);
        if (clean) await expect(result).resolves.toEqual(confirmation);
        else
          await expect(result).rejects.toMatchObject({
            code: "uncertain",
            message:
              "The Equity result is unconfirmed. Check the authoritative record.",
          });
        expect(posts).toBe(1);
        expect(https).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            host: "worker.internal",
            servername: "worker.internal",
            rejectUnauthorized: true,
            ALPNProtocols: ["http/1.1"],
          }),
        );
      } finally {
        const closed = once(server, "close");
        server.close();
        for (const peer of peers) peer.destroy();
        await closed;
      }
    },
  );
});

async function proposal(importing: boolean) {
  const fields = { ...identity, submission_id: uuid("7"), evidence: [] };
  const input = importing
    ? {
        ...fields,
        command: "propose_import" as const,
        intent: "import_ocf" as const,
        files: [{ name: "manifest.json", bytes_base64url: "e30" }],
      }
    : {
        ...fields,
        command: "propose_native" as const,
        intent: "post_native" as const,
        objects_base64url: "W10",
      };
  return { ...input, submission_sha256: await equitySubmissionSha256(input) };
}

it.each([false, true])(
  "binds the proposal command and acknowledgement (import=%s)",
  async (importing) => {
    setMembership({
      ...membership,
      role: "member",
      workspace_scopes: ["equity"],
    });
    const command = await proposal(importing);
    const receipt = {
      command: command.command,
      submission_sha256: command.submission_sha256,
      receipt: {
        ...identity,
        request_id: uuid("8"),
        submission_id: command.submission_id,
        intent: command.intent,
        review_sha256: approved.review_sha256,
        batch_sha256: approved.batch_sha256,
        proposed_at: identity.membership_updated_at,
      },
    };
    const { write } = serve(JSON.stringify(receipt));
    await expect(sendEquityCommand(command)).resolves.toEqual(receipt);
    expect(JSON.parse(write.mock.calls[1]?.[0].toString() ?? "")).toEqual(
      command,
    );

    serve(JSON.stringify({ ...receipt, submission_sha256: "e".repeat(64) }));
    await expect(sendEquityCommand(command)).rejects.toMatchObject({
      code: "uncertain",
    });
    expect(http).toHaveBeenCalledTimes(2);
  },
);

it.each([
  { id: uuid("9"), is_anonymous: false },
  { updated_at: "2026-12-14T11:12:13.123457+00:00" },
  { company_id: uuid("9") },
  { user_id: uuid("9") },
  { role: "member", workspace_scopes: ["equity"] },
  { role: "counsel", workspace_scopes: ["equity"] },
])(
  "denies a changed or unauthorized grant before dispatch (%j)",
  async (change) => {
    setMembership({ ...membership, ...change });
    await expect(sendEquityCommand(execution)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(http).not.toHaveBeenCalled();
  },
);

it("denies proposals without current write scope", async () => {
  setMembership({
    ...membership,
    role: "member",
    workspace_scopes: ["record"],
  });
  await expect(sendEquityCommand(await proposal(false))).rejects.toMatchObject({
    code: "forbidden",
  });
  expect(http).not.toHaveBeenCalled();
});

it.each([{ company_id: uuid("9") }, { actor_id: uuid("9") }])(
  "denies a command for a different workspace or actor (%j)",
  async (change) => {
    await expect(
      sendEquityCommand({ ...execution, ...change }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(from).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  },
);

it("rejects a session token verified for a different user", async () => {
  getUser.mockResolvedValueOnce({
    data: { user: { id: identity.actor_id, is_anonymous: false } },
    error: null,
  });
  getUser.mockResolvedValueOnce({
    data: { user: { id: uuid("9"), is_anonymous: false } },
    error: null,
  });
  await expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
});

it.each([
  { cookieUser: true, bearerUser: false, claim: false, authCalls: 1 },
  { cookieUser: false, bearerUser: true, claim: false, authCalls: 2 },
  { cookieUser: undefined, bearerUser: false, claim: false, authCalls: 1 },
  { cookieUser: false, bearerUser: "false", claim: false, authCalls: 2 },
  { cookieUser: false, bearerUser: false, claim: true, authCalls: 2 },
  { cookieUser: false, bearerUser: false, claim: null, authCalls: 2 },
  { cookieUser: false, bearerUser: false, claim: "false", authCalls: 2 },
])(
  "denies an anonymous or unverified Equity identity despite a matching grant (%#)",
  async ({ cookieUser, bearerUser, claim, authCalls }) => {
    setToken(undefined, { is_anonymous: claim });
    for (const is_anonymous of [cookieUser, bearerUser]) {
      getUser.mockResolvedValueOnce({
        data: { user: { id: identity.actor_id, is_anonymous } },
        error: null,
      });
    }
    await expect(sendEquityCommand(execution)).rejects.toMatchObject({
      code: "unauthenticated",
      message: "Sign in to access Equity.",
    });
    expect(getUser).toHaveBeenCalledTimes(authCalls);
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  },
);

it("rejects a token that expires during grant verification", async () => {
  vi.useFakeTimers();
  const expires = Math.floor(Date.now() / 1000) + 1;
  setToken(expires);
  membershipHeader.mockImplementationOnce(() =>
    vi.setSystemTime(expires * 1000),
  );
  await expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  expect(http).not.toHaveBeenCalled();
});

it.each([
  undefined,
  "http://localhost",
  "http://127.1",
  "http://0x7f000001",
  "http://[::1]",
  "https://@worker.internal",
  "https://worker.internal:",
  "https://worker.internal/a",
  "https://worker.internal?",
  "https://worker.internal/#",
  "https://worker.internal\\",
  "https://worker.internal\n",
])("rejects unsafe or missing origin %j", async (origin) => {
  vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
  await expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(getUser).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
  expect(https).not.toHaveBeenCalled();
});

it("rejects tampered submission digests and disallows opaque request fields", async () => {
  const proposalCommand = await proposal(false);
  await expect(
    sendEquityCommand({
      ...proposalCommand,
      submission_sha256: "e".repeat(64),
    }),
  ).rejects.toMatchObject({ code: "invalid_request" });
  const extra = { ...execution, approval: true };
  await expect(sendEquityCommand(extra)).rejects.toMatchObject({
    code: "invalid_request",
  });
  expect(getUser).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
});

it.each([
  [
    "redirect",
    undefined,
    { status: 307, headers: { location: "https://other.invalid" } },
  ],
  ["other status", undefined, { status: 503 }],
  ["compression", undefined, { headers: { "content-encoding": "gzip" } }],
  ["cacheable reply", undefined, { headers: { "cache-control": "public" } }],
  [
    "duplicate content type",
    undefined,
    { headers: { "content-type": "application/json, application/json" } },
  ],
  [
    "ambiguous framing",
    undefined,
    { headers: { "transfer-encoding": "chunked" } },
  ],
  [
    "chunked-only response",
    null,
    { headers: { "transfer-encoding": "chunked" } },
  ],
  ["lengthless response", null, {}],
  ["partial response", "{", { headers: { "content-length": "5" } }],
  ["socket close without EOF", undefined, { abruptClose: true }],
  [
    "duplicate content length",
    undefined,
    { extraHeaders: [["Content-Length", "1"]] },
  ],
  [
    "partial content header",
    undefined,
    { headers: { "content-range": "bytes 0-0/10" } },
  ],
  ["declared trailers", undefined, { headers: { trailer: "Content-Type" } }],
  ["length mismatch", undefined, { headers: { "content-length": "1" } }],
  [
    "oversized length",
    undefined,
    {
      headers: { "content-length": String(equityWireLimits.responseBytes + 1) },
    },
  ],
  ["malformed UTF-8", Buffer.of(0xff), {}],
  [
    "duplicate JSON member",
    JSON.stringify(confirmation).replace("{", '{"command":"execute_approved",'),
    {},
  ],
  [
    "substituted acknowledgement",
    JSON.stringify({
      ...confirmation,
      receipt: { ...confirmation.receipt, decision_id: uuid("9") },
    }),
    {},
  ],
] as const)(
  "treats a %s as uncertain without retry",
  async (_label, body, options) => {
    const { write } = serve(body, options);
    await expect(sendEquityCommand(execution)).rejects.toMatchObject({
      code: "uncertain",
    });
    expect(write).toHaveBeenCalledTimes(2);
    expect(http).toHaveBeenCalledOnce();
  },
);

it("treats a transport error after the complete receipt as uncertain", async () => {
  const { write, destroy } = serve(undefined, {
    transportError: new Error("Fixture transport failed after the body"),
  });
  await expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "uncertain",
    message:
      "The Equity result is unconfirmed. Check the authoritative record.",
  });
  expect(destroy).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledTimes(2);
  expect(http).toHaveBeenCalledOnce();
});

it.each(["same read", "later read"])(
  "rejects a second HTTP response in the %s after one POST",
  async (placement) => {
    const reply = JSON.stringify(confirmation);
    const second = Buffer.from(
      `HTTP/1.1 200 OK\r\nContent-Length: ${Buffer.byteLength(reply)}\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n${reply}`,
    );
    const later = placement === "later read";
    const { sent, emitBytes, close, write, destroy } = serve(reply, {
      holdOpen: later,
      suffix: later ? undefined : second,
    });
    const pending = sendEquityCommand(execution);
    const result = expect(pending).rejects.toMatchObject({
      code: "uncertain",
      message:
        "The Equity result is unconfirmed. Check the authoritative record.",
    });
    if (later) {
      const settled = vi.fn();
      void pending.then(settled, settled);
      await sent;
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(settled).not.toHaveBeenCalled();
      emitBytes(second);
      close();
    }
    await result;
    expect(destroy).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledTimes(2);
    expect(http).toHaveBeenCalledExactlyOnceWith({
      host: "127.0.0.1",
      port: 4210,
    });
  },
);

it("rejects an informational response before the receipt", async () => {
  serve(null, {
    status: 103,
    suffix: Buffer.from("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"),
  });
  await expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "uncertain",
  });
  expect(http).toHaveBeenCalledOnce();
});

it("validates response headers past Node's default field count", async () => {
  const padding = Array.from(
    { length: DEFAULT_RESPONSE_HEADER_COUNT },
    () => ["x", "1"] as const,
  );
  serve(undefined, { extraHeaders: padding });
  await expect(sendEquityCommand(execution)).resolves.toEqual(confirmation);

  serve(undefined, { extraHeaders: [...padding, ["cache-control", "public"]] });
  await expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "uncertain",
  });
  expect(http).toHaveBeenCalledTimes(2);
});

it("treats a response header block above the byte limit as uncertain", async () => {
  serve(undefined, { extraHeaders: [["x", "1".repeat(16 * 1024)]] });
  await expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "uncertain",
  });
  expect(http).toHaveBeenCalledOnce();
});

it("rejects oversized streamed bytes without trusting the advertised length", async () => {
  const { sent, emitBytes, destroy } = serve(undefined, {
    holdOpen: true,
  });
  const result = expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "uncertain",
  });
  await sent;
  emitBytes(Buffer.alloc(16 * 1024 + equityWireLimits.responseBytes + 1));
  await result;
  expect(destroy).toHaveBeenCalledOnce();
  expect(http).toHaveBeenCalledOnce();
});

it("applies the deadline even when the timer cannot run before dispatch", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  membershipHeader.mockImplementationOnce(() => now.mockReturnValue(30_001));
  await expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "timeout",
  });
  expect(http).not.toHaveBeenCalled();
});

it("times out an authentication lookup that never settles", async () => {
  vi.useFakeTimers();
  getUser.mockReturnValue(new Promise(() => {}));
  const result = expect(sendEquityCommand(execution)).rejects.toMatchObject({
    code: "timeout",
  });
  await vi.advanceTimersByTimeAsync(30_000);
  await result;
  expect(vi.mocked(createSessionClient).mock.calls[0]?.[0]?.aborted).toBe(true);
  expect(http).not.toHaveBeenCalled();
});

it("rejects cancellation before authentication", async () => {
  await expect(
    sendEquityCommand(execution, AbortSignal.abort("fixture detail")),
  ).rejects.toMatchObject({
    code: "cancelled",
    message: "The Equity request was cancelled before dispatch.",
  });
  expect(getUser).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
});

it.each(["deadline", "cancellation"])(
  "closes the exchange on %s and never retries",
  async (cause) => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const { sent, destroy } = serve(undefined, { holdOpen: true });
    const result = expect(
      sendEquityCommand(execution, controller.signal),
    ).rejects.toMatchObject({
      code: "uncertain",
      message:
        "The Equity result is unconfirmed. Check the authoritative record.",
    });
    await vi.advanceTimersByTimeAsync(0);
    await sent;
    expect(http).toHaveBeenCalledOnce();
    if (cause === "deadline") await vi.advanceTimersByTimeAsync(30_000);
    else controller.abort("fixture detail");
    await result;
    expect(destroy).toHaveBeenCalledOnce();
    expect(http).toHaveBeenCalledOnce();
  },
);
