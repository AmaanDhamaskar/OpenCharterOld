import { createServer, type RequestListener } from "node:http";
import {
  createVaultRoute,
  vaultDeadlineMs,
  type VaultRouteOptions,
} from "./vault.ts";

export function createHealthServer(options: VaultRouteOptions = {}) {
  const vault = createVaultRoute(options);
  const serve: RequestListener = (request, response) => {
    const path = request.url?.split("?", 1)[0];

    if (path === "/vault") {
      void vault(request, response);
      return;
    }

    response.setHeader("Cache-Control", "no-store");

    if (path !== "/health") {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }

    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ status: "ok" }));
  };
  const server = createServer(
    {
      headersTimeout: 10_000,
      requestTimeout: vaultDeadlineMs,
      connectionsCheckingInterval: 1_000,
    },
    serve,
  );
  server.timeout = 30_000;
  server.on("checkContinue", (request, response) => {
    if (request.url?.split("?", 1)[0] !== "/vault") response.writeContinue();
    serve(request, response);
  });
  return server;
}
