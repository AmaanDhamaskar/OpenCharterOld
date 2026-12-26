import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { readFileSync } from "node:fs";
import type { RequestListener } from "node:http";
import { createServer } from "node:https";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { createAgentSupabaseFetch } from "@opencharter/core/server/agent-verified-fetch";
import { createStandaloneSupabaseFetch } from "@opencharter/core/server/standalone-verified-fetch";

const createProtectedFetch =
  process.argv[4] === "standalone"
    ? createStandaloneSupabaseFetch
    : createAgentSupabaseFetch;

const failure = { message: "Agent Supabase request unavailable" };
function isRedactedAbort(error: unknown) {
  return (
    error instanceof DOMException &&
    error.name === "AbortError" &&
    error.message === "Agent Supabase request aborted" &&
    !("cause" in error)
  );
}

async function withPeer(
  certificate: "trusted" | "untrusted",
  listener: RequestListener,
  exercise: (peer: {
    port: number;
    connections: () => number;
    open: () => number;
  }) => Promise<void>,
) {
  const directory = process.argv[3];
  const key = readFileSync(join(directory, certificate + ".key"));
  const cert = readFileSync(join(directory, certificate + ".crt"));
  const server = createServer({ key, cert }, listener);
  key.fill(0);
  const sockets = new Set<Duplex>();
  let connections = 0;
  server.on("connection", (socket) => {
    connections++;
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  try {
    await once(server.listen(0, "127.0.0.1"), "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    await exercise({
      port: address.port,
      connections: () => connections,
      open: () => sockets.size,
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function warmPool() {
  let requests = 0;
  await withPeer(
    "untrusted",
    (incoming, response) => {
      requests++;
      assert(!incoming.headers.authorization && !incoming.headers.apikey);
      response.writeHead(204).end();
    },
    async ({ port, connections, open }) => {
      const origin = "https://127.0.0.1:" + port;
      const protectedFetch = createProtectedFetch(origin);
      const url = new URL("/auth/v1/user", origin);
      const options = { headers: { Authorization: "Bearer fixture" } };
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
      try {
        const warm = await fetch(url);
        assert.equal(warm.status, 204);
        assert.equal(requests, 1);
        assert.equal(open(), 1);
        await assert.rejects(protectedFetch(url, options), failure);
        assert.equal(connections(), 1);
      } finally {
        delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      }
      await assert.rejects(protectedFetch(url, options), failure);
      assert.equal(connections(), 2);
      assert.equal(open() >= 1, true);
      assert.equal(requests, 1);
    },
  );
}

async function verifiedPeer() {
  const json = JSON.stringify({ text: "é" });
  let requests = 0;
  await withPeer(
    "trusted",
    async (incoming, response) => {
      requests++;
      assert.equal(incoming.headers["accept-encoding"], "identity");
      assert.equal(incoming.headers["cache-control"], "no-store, no-cache");
      assert.equal(incoming.headers.authorization, "Bearer fixture");
      if (incoming.method === "POST") {
        assert.equal(incoming.url, "/auth/v1/token?grant_type=refresh_token");
        const length = String(Buffer.byteLength(json));
        assert.equal(incoming.headers["content-length"], length);
        const parts: Buffer[] = [];
        for await (const part of incoming) parts.push(part);
        assert.equal(Buffer.concat(parts).toString(), json);
        response.writeHead(204).end();
        return;
      }
      assert.equal(incoming.method, "GET");
      assert.equal(incoming.url, "/rest/v1/memberships?select=id");
      response
        .writeHead(409, "Fixture Conflict", {
          "Content-Type": "application/json",
          "Set-Cookie": ["one=1", "two=2"],
        })
        .end('{"synthetic":true}');
    },
    async ({ port, connections }) => {
      const origin = "https://localhost:" + port;
      const protectedFetch = createProtectedFetch(origin);
      const headers = new Headers({
        Authorization: "Bearer fixture",
        "Accept-Encoding": "gzip",
      });
      const reply = await protectedFetch(
        new URL("/rest/v1/memberships?select=id", origin),
        { method: "gEt", headers },
      );
      assert.equal(reply.status, 409);
      assert.equal(reply.statusText, "Fixture Conflict");
      assert.equal(reply.redirected, false);
      assert.equal(reply.headers.get("content-type"), "application/json");
      assert.deepEqual(reply.headers.getSetCookie(), ["one=1", "two=2"]);
      assert.deepEqual(await reply.json(), { synthetic: true });
      const refresh = origin + "/auth/v1/token?grant_type=refresh_token";
      const auth = await protectedFetch(refresh, {
        method: "pOsT",
        headers: [
          ["Authorization", "Bearer fixture"],
          ["Content-Type", "application/json;charset=UTF-8"],
        ],
        body: json,
      });
      assert.equal(auth.status, 204);
      assert.equal(auth.body, null);
      assert.equal(connections(), 2);

      for (const [name, value] of [
        ["NODE_DEBUG", "https"],
        ["NODE_DEBUG_NATIVE", "tls"],
        ["SSLKEYLOGFILE", "fixture.keys"],
        ["NODE_OPTIONS", '"--tls_keylog=fixture.keys"'],
      ]) {
        process.env[name] = value;
        try {
          await assert.rejects(
            protectedFetch(origin + "/auth/v1/user", { headers }),
            failure,
          );
          assert.equal(connections(), 2);
        } finally {
          delete process.env[name];
        }
      }

      const recovered = await protectedFetch(
        origin + "/rest/v1/memberships?select=id",
        { headers },
      );
      assert.deepEqual(await recovered.json(), { synthetic: true });
      assert.equal(connections(), 3);

      const wrongOrigin = "https://127.0.0.1:" + port;
      await assert.rejects(
        createProtectedFetch(wrongOrigin)(wrongOrigin + "/auth/v1/user", {
          headers,
        }),
        failure,
      );
      assert.equal(requests, 3);
      assert.equal(connections(), 4);
    },
  );
}

async function streamedReplies() {
  const pending = new EventEmitter();
  let disconnect = () => {};
  let closed: Promise<unknown> = Promise.resolve();
  let requests = 0;
  await withPeer(
    "trusted",
    (incoming, response) => {
      requests++;
      switch (incoming.url) {
        case "/rest/v1/redirect":
          response.writeHead(302, { Location: "/rest/v1/stream" }).end();
          break;
        case "/rest/v1/encoded":
          response.setHeader("Content-Encoding", "gzip").end("fixture");
          break;
        case "/rest/v1/pending":
          closed = once(response, "close");
          pending.emit("dispatched");
          break;
        default:
          closed = once(response, "close");
          disconnect = () => response.destroy();
          if (incoming.url === "/rest/v1/incomplete")
            response.setHeader("Content-Length", "10");
          response.write("one");
      }
    },
    async ({ port }) => {
      const origin = "https://localhost:" + port;
      const protectedFetch = createProtectedFetch(origin);
      const read = (name: string, signal?: AbortSignal) =>
        protectedFetch(origin + "/rest/v1/" + name, { signal });

      await assert.rejects(read("redirect"), failure);
      await assert.rejects(read("encoded"), failure);
      assert.equal(requests, 2);
      const reason = new Error("fixture detail", {
        cause: new Error("fixture"),
      });
      const stopped = AbortSignal.abort(reason);
      await assert.rejects(read("stream", stopped), isRedactedAbort);
      assert.equal(requests, 2);

      const beforeHeaders = new AbortController();
      const dispatched = once(pending, "dispatched");
      const waiting = read("pending", beforeHeaders.signal);
      await dispatched;
      beforeHeaders.abort(reason);
      await assert.rejects(waiting, isRedactedAbort);
      await closed;

      const stream = await read("stream");
      const consumer = stream.body?.getReader();
      assert(consumer);
      const decode = new TextDecoder();
      assert.equal(decode.decode((await consumer.read()).value), "one");
      await consumer.cancel();
      await closed;

      const abort = new AbortController();
      const inFlight = await read("stream", abort.signal);
      abort.abort(reason);
      await closed;
      await assert.rejects(inFlight.text(), isRedactedAbort);

      const partial = await read("incomplete");
      const reader = partial.body?.getReader();
      assert(reader);
      assert.equal(decode.decode((await reader.read()).value), "one");
      disconnect();
      await assert.rejects(reader.read(), failure);
      await closed;
      assert.equal(requests, 6);
    },
  );
}

const cases = { warmPool, verifiedPeer, streamedReplies };
const exercise = cases[process.argv[2] as keyof typeof cases];
await exercise().catch(() => {
  process.exitCode = 1;
});
