import type { Server } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHealthServer } from "./health.ts";

describe("worker health server", () => {
  let server: Server;
  let url: URL;

  beforeAll(async () => {
    server = createHealthServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");

    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a TCP address for the worker health server");
    }
    url = new URL(`http://127.0.0.1:${address.port}/health`);
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it("reports liveness as uncached JSON", async () => {
    const response = await fetch(url);

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toBe("application/json");
    await expect(response.json()).resolves.toEqual({ status: "ok" });
  });

  it("answers HEAD without a body", async () => {
    const response = await fetch(url, { method: "HEAD" });

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("");
  });

  it("rejects methods other than GET and HEAD on the health route", async () => {
    const response = await fetch(url, { method: "POST" });

    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
  });

  it("keeps private scenario saves disabled without a handler", async () => {
    const endpoint = new URL("/equity/scenarios/save", url);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer fictional-session",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.text()).resolves.toBe("");

    const wrongMethod = await fetch(endpoint);
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("Allow")).toBe("POST");
  });

  it("returns 404 for other routes", async () => {
    const response = await fetch(new URL("/missing", url));

    expect(response.status).toBe(404);
  });
});
