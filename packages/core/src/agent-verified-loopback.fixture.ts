import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import { createAgentSupabaseFetch } from "@opencharter/core/server/agent-verified-fetch";
import { createStandaloneSupabaseFetch } from "@opencharter/core/server/standalone-verified-fetch";

const createVerifiedFetch =
  process.argv[2] === "standalone"
    ? createStandaloneSupabaseFetch
    : createAgentSupabaseFetch;
const bearer = "Bearer fixture-loopback-user";
const json = JSON.stringify({ refresh_token: "fixture-refresh-é" });
const failure = { message: "Agent Supabase request unavailable" };
const redactedAbort = (error: unknown) =>
  error instanceof DOMException &&
  error.name === "AbortError" &&
  error.message === "Agent Supabase request aborted" &&
  !("cause" in error);

async function exercise() {
  const requests: string[] = [];
  const stream = new EventEmitter();
  let closed: Promise<unknown> = Promise.resolve();
  let disconnect = () => {};
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    requests.push(path);
    if (
      request.headers.authorization !== bearer ||
      request.headers["accept-encoding"] !== "identity" ||
      request.headers["cache-control"] !== "no-store, no-cache"
    ) {
      response.writeHead(400).end();
      return;
    }

    switch (path) {
      case "/auth/v1/user":
        response
          .writeHead(200, "Fixture User", {
            "Content-Type": "application/json",
          })
          .end('{"synthetic":true}');
        break;
      case "/auth/v1/token?grant_type=refresh_token": {
        const chunks: Buffer[] = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => {
          const valid =
            request.method === "POST" &&
            request.headers["content-type"] === "application/json" &&
            request.headers["content-length"] ===
              String(Buffer.byteLength(json)) &&
            Buffer.concat(chunks).toString() === json;
          response.writeHead(valid ? 204 : 400).end();
        });
        break;
      }
      case "/auth/v1/redirect":
        response
          .writeHead(307, {
            Location: process.env.HTTP_PROXY + "/auth/v1/user",
          })
          .end();
        break;
      case "/rest/v1/encoded":
        response.writeHead(200, { "Content-Encoding": "gzip" }).end("fixture");
        break;
      case "/rest/v1/framing":
        response
          .writeHead(200, { "Transfer-Encoding": "gzip, chunked" })
          .end("fixture");
        break;
      case "/rest/v1/pending":
        closed = once(response, "close");
        stream.emit("pending");
        break;
      default:
        closed = once(response, "close");
        disconnect = () => response.destroy();
        if (path === "/rest/v1/incomplete")
          response.setHeader("Content-Length", "4");
        response.write(Buffer.from([0xe2, 0x82, 0xac]));
    }
  });

  try {
    await once(server.listen(0, "127.0.0.1"), "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;

    // The parent proxy rejects the harmless control instead of forwarding it.
    const intercepted = await fetch(origin + "/control").then(
      (response) => response.status === 407,
      () => true,
    );
    assert.equal(intercepted, true);
    assert.deepEqual(requests, []);

    const verified = createVerifiedFetch(origin);
    const headers = { Authorization: bearer };
    const user = await verified(new URL("/auth/v1/user", origin), { headers });
    assert.equal(user.status, 200);
    assert.equal(user.statusText, "Fixture User");
    assert.deepEqual(await user.json(), { synthetic: true });

    const refresh = await verified(
      origin + "/auth/v1/token?grant_type=refresh_token",
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: json,
      },
    );
    assert.equal(refresh.status, 204);
    assert.equal(refresh.body, null);
    await assert.rejects(
      verified(origin + "/auth/v1/redirect", { headers }),
      failure,
    );
    const read = (name: string, signal?: AbortSignal) =>
      verified(origin + "/rest/v1/" + name, { headers, signal });
    await assert.rejects(read("encoded"), failure);
    await assert.rejects(read("framing"), failure);

    const reason = new Error("fixture detail", { cause: new Error("fixture") });
    await assert.rejects(
      read("stream", AbortSignal.abort(reason)),
      redactedAbort,
    );
    const beforeHeaders = new AbortController();
    const pending = once(stream, "pending");
    const waiting = read("pending", beforeHeaders.signal);
    await pending;
    beforeHeaders.abort(reason);
    await assert.rejects(waiting, redactedAbort);
    await closed;

    const partial = await read("incomplete");
    const reader = partial.body?.getReader();
    assert(reader);
    assert.deepEqual(
      Uint8Array.from((await reader.read()).value ?? []),
      Uint8Array.of(0xe2, 0x82, 0xac),
    );
    disconnect();
    await assert.rejects(reader.read(), failure);
    await closed;

    const cancel = (await read("cancel")).body?.getReader();
    assert(cancel);
    await cancel.cancel();
    await closed;

    const controller = new AbortController();
    const inFlight = await read("stream", controller.signal);
    controller.abort(reason);
    await closed;
    await assert.rejects(inFlight.text(), redactedAbort);

    assert.deepEqual(requests, [
      "/auth/v1/user",
      "/auth/v1/token?grant_type=refresh_token",
      "/auth/v1/redirect",
      "/rest/v1/encoded",
      "/rest/v1/framing",
      "/rest/v1/pending",
      "/rest/v1/incomplete",
      "/rest/v1/cancel",
      "/rest/v1/stream",
    ]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

await exercise().catch(() => {
  process.exitCode = 1;
});
