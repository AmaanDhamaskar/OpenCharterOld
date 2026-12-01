import { createServer } from "node:http";

export function createHealthServer() {
  return createServer((request, response) => {
    const path = request.url?.split("?", 1)[0];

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
  });
}
