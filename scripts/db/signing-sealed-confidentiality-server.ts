// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import ts from "typescript";
import {
  check,
  fixtureStorage,
} from "./signing-sealed-confidentiality-storage.ts";

const signing = new URL("../../packages/signing/", import.meta.url);
const fromSigning = createRequire(new URL("package.json", signing));
const zodRoot = dirname(fromSigning.resolve("zod/package.json"));
const browserModules = new Set([
  "/sealed/browser-data.ts",
  "/sealed/confidentiality-browser.fixture.ts",
  "/sealed/confidentiality-pdf.fixture.ts",
  "/sealed/payloads.ts",
  "/sealed/shared-pdf-frame.ts",
  "/sealed/shared-pdf-profile.ts",
  "/pdf/bytes.ts",
  "/pdf/limits.ts",
  "/pdf/seal-reservation.ts",
]);
const apiRoutes = new Set(["/plan", "/upload", "/receipt", "/artifact"]);
const originHost = "127.0.0.1";
const html = `<!doctype html><meta charset="utf-8">
<title>Synthetic sealed PDF fixture</title>
<script type="importmap">{"imports":{"zod":"/vendor/index.js"}}</script>`;
const storage = fixtureStorage(process.argv[2]);
const observed: {
  method: string;
  path: string;
  headers: string[];
  body: string;
}[] = [];
let enabled = false;
let stored = false;
let active = false;

function reply(
  response: ServerResponse,
  status: number,
  body?: string | Buffer<ArrayBufferLike>,
  type = "application/json",
) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": type,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
  });
  response.end(body);
}

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    check(Buffer.isBuffer(chunk), "Unexpected fixture upload stream.");
    bytes += chunk.length;
    check(bytes <= 24_000, "Fixture upload exceeded its byte limit.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function serveModule(path: string, response: ServerResponse) {
  if (browserModules.has(path)) {
    const input = readFileSync(new URL("src" + path, signing), "utf8");
    const result = ts.transpileModule(input, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        verbatimModuleSyntax: true,
      },
    });
    reply(response, 200, result.outputText, "text/javascript; charset=utf-8");
    return true;
  }
  if (/^\/vendor\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.js$/.test(path)) {
    const js = readFileSync(
      join(zodRoot, path.slice("/vendor/".length)),
      "utf8",
    );
    reply(response, 200, js, "text/javascript; charset=utf-8");
    return true;
  }
  return false;
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  const { method, url: path } = request;
  if (!method || !path) return reply(response, 404);
  if (method === "GET" && path === "/") {
    return reply(response, 200, html, "text/html; charset=utf-8");
  }
  if (method === "GET" && path === "/favicon.ico") return reply(response, 204);
  if (method === "GET" && serveModule(path, response)) return;
  if (!apiRoutes.has(path)) return reply(response, 404);

  const body = await readBody(request);
  observed.push({ method, path, headers: request.rawHeaders, body });
  if (!enabled || active) return reply(response, 404);
  active = true;
  try {
    if (method === "GET" && path === "/plan" && !stored) {
      return reply(response, 200, JSON.stringify(storage.plan));
    }
    if (method === "POST" && path === "/upload" && !stored) {
      await storage.persist(JSON.parse(body) as unknown);
      stored = true;
      return reply(response, 204);
    }
    if (method === "GET" && path === "/receipt" && stored) {
      return reply(response, 200, JSON.stringify(await storage.receipts()));
    }
    if (method === "POST" && path === "/artifact" && stored) {
      const selection = JSON.parse(body) as {
        slot?: unknown;
        version?: unknown;
      };
      if (
        Object.keys(selection).length !== 2 ||
        typeof selection.slot !== "number" ||
        typeof selection.version !== "string"
      ) {
        return reply(response, 404);
      }
      const frame = await storage.release(selection.slot, selection.version);
      return frame
        ? reply(response, 200, frame, "application/octet-stream")
        : reply(response, 404);
    }
    return reply(response, 404);
  } finally {
    active = false;
  }
}

const server = createServer((request, response) => {
  void handle(request, response).catch(() => reply(response, 500));
});

await storage.standardControl();
server.listen(0, originHost, () => {
  const listener = server.address();
  check(listener && typeof listener === "object", "No fixture listener.");
  process.send?.({ port: listener.port });
});
process.on("message", (message) => {
  if (message === "enable" && !enabled) {
    enabled = true;
    process.send?.({ enabled: true });
  }
  if (message === "inventory" && stored && !active) {
    void storage.inventory().then(
      (rows) => process.send?.({ rows, observed }),
      () => process.send?.({ inventoryFailed: true }),
    );
  }
});
process.on("disconnect", () => {
  server.close();
  void storage.close();
});
