// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createRequire } from "node:module";
import { dirname, join, posix } from "node:path";
import { env } from "node:process";
import ts from "typescript";
import {
  fixtureIntakeAttemptHeader,
  fixtureIntakePageHeader,
  type FixtureRequestObservation,
} from "./confidentiality-browser.fixture.ts";
import {
  fixtureIntakeEvidence,
  fixtureIntakeScope,
} from "./confidentiality-intake.fixture.ts";
import { check, fixtureStorage } from "./confidentiality-storage.fixture.ts";
import { createSealedIntakeGate } from "./intake-policy.ts";
import { sealedIntakeEnabled } from "./intake-setting.server.ts";

const signing = new URL("../../", import.meta.url);
const fromSigning = createRequire(new URL("package.json", signing));
const zodRoot = dirname(fromSigning.resolve("zod/package.json"));
const browserModules = new Set([
  "/sealed/browser-data.ts",
  "/sealed/intake-policy.ts",
  "/document-grants.ts",
  "/envelope-plan.ts",
  "/placement-checks.ts",
  "/sealed/confidentiality-browser.fixture.ts",
  "/sealed/confidentiality-pdf.fixture.ts",
  "/sealed/payloads.ts",
  "/sealed/shared-pdf-frame.ts",
  "/sealed/shared-pdf-profile.ts",
  "/pdf/bytes.ts",
  "/pdf/limits.ts",
  "/pdf/seal-reservation.ts",
]);
const browserHeaders = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "cache-control",
  "connection",
  "content-length",
  "content-type",
  "host",
  "origin",
  "pragma",
  "priority",
  "referer",
  fixtureIntakeAttemptHeader,
  fixtureIntakePageHeader,
  "sec-ch-ua",
  "sec-ch-ua-mobile",
  "sec-ch-ua-platform",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "sec-fetch-user",
  "upgrade-insecure-requests",
  "user-agent",
]);
const versionId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const originHost = "127.0.0.1";
const html = `<!doctype html><meta charset="utf-8">
<title>Synthetic sealed PDF fixture</title>
<script type="importmap">{"imports":{"zod":"/vendor/index.js"}}</script>`;
const storage = fixtureStorage(process.argv[2]);
const observed: FixtureRequestObservation[] = [];
const vendorModules = new Map<string, string>();

function initiatorHtml(pageId: string) {
  return `${html}
<meta name="${fixtureIntakePageHeader}" content="${pageId}">
<script>
const page = document.querySelector('meta[name="${fixtureIntakePageHeader}"]');
addEventListener("pagehide", () => {
  page.remove();
  void fetch("/leave", {
    method: "POST",
    cache: "no-store",
    keepalive: true,
    headers: {"${fixtureIntakePageHeader}": page.content},
  }).catch(() => {});
}, { once: true });
</script>`;
}

function loadVendorModule(path: string) {
  if (vendorModules.has(path)) return;
  check(
    /^\/vendor\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.js$/.test(path),
    "Unexpected vendor module.",
  );
  const source = readFileSync(
    join(zodRoot, path.slice("/vendor/".length)),
    "utf8",
  );
  vendorModules.set(path, source);
  const module = ts.createSourceFile(path, source, ts.ScriptTarget.ES2022);
  for (const statement of module.statements) {
    if (
      !ts.isImportDeclaration(statement) &&
      !ts.isExportDeclaration(statement)
    ) {
      continue;
    }
    const specifier = statement.moduleSpecifier;
    if (!specifier) continue;
    check(
      ts.isStringLiteral(specifier) && specifier.text.startsWith("."),
      "Unexpected vendor dependency.",
    );
    loadVendorModule(posix.join(posix.dirname(path), specifier.text));
  }
}

let scope = fixtureIntakeScope(storage.plan[0]);
const { documentId, sourceVersionId } = storage.plan[0].context;
type FixtureEvidence = ReturnType<typeof fixtureIntakeEvidence>;
type OptionalEvidence = "selection" | "release" | "administrator";
let evidence:
  | (Omit<FixtureEvidence, OptionalEvidence> &
      Partial<Pick<FixtureEvidence, OptionalEvidence>>)
  | undefined;
let gate = createSealedIntakeGate(scope, storage.plan);
let initiatingPage: string | undefined;
let selectedPage: string | undefined;
let stored = false;
let active = false;
let receiving = false;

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
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    Buffer.concat(chunks),
  );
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
  const js = vendorModules.get(path);
  if (js === undefined) return false;
  reply(response, 200, js, "text/javascript; charset=utf-8");
  return true;
}

function observe(request?: IncomingMessage) {
  const observation: FixtureRequestObservation = {
    method: request?.method ?? "",
    path: request?.url ?? "",
    headers: request?.rawHeaders ?? [],
    body: "",
    bodyRead: false,
    expected: false,
    status: null,
  };
  observed.push(observation);
  return observation;
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  const observation = observe(request);
  response.once("finish", () => {
    observation.status = response.statusCode;
  });
  const { method, path, headers } = observation;
  if (
    headers.some(
      (header, index) =>
        index % 2 === 0 && !browserHeaders.has(header.toLowerCase()),
    )
  ) {
    return reply(response, 404);
  }

  const attemptId = request.headers[fixtureIntakeAttemptHeader];
  const pageId = request.headers[fixtureIntakePageHeader];
  const matchesAttempt = () =>
    initiatingPage !== undefined &&
    pageId === initiatingPage &&
    pageId === selectedPage &&
    attemptId === scope.attemptId;

  if (method === "POST" && (path === "/cancel" || path === "/leave")) {
    observation.expected =
      typeof pageId === "string" &&
      versionId.test(pageId) &&
      (path === "/leave"
        ? attemptId === undefined
        : typeof attemptId === "string" && versionId.test(attemptId));
    if (
      !observation.expected ||
      pageId !== initiatingPage ||
      (path === "/cancel" && !matchesAttempt())
    ) {
      return reply(response, 404);
    }
    gate.retire();
    if (path === "/leave") initiatingPage = undefined;
    return reply(response, 204);
  }

  if (method === "GET" && path === "/plan") {
    observation.expected =
      request.headers["content-length"] === undefined ||
      request.headers["content-length"] === "0";
    if (
      !observation.expected ||
      stored ||
      active ||
      receiving ||
      !matchesAttempt() ||
      !gate.admit("before-content", sealedIntakeEnabled(), evidence, Date.now())
    ) {
      return reply(response, 404);
    }
    return reply(
      response,
      200,
      JSON.stringify({ attemptId, artifacts: storage.plan }),
    );
  }

  const isUpload = method === "POST" && path === "/upload";
  const uploadGate = isUpload ? gate : undefined;
  if (isUpload) {
    observation.expected =
      request.headers["content-type"] === "application/json";
    if (!matchesAttempt()) return reply(response, 404);
    if (
      !observation.expected ||
      stored ||
      active ||
      receiving ||
      !gate.admit("check-upload", sealedIntakeEnabled(), evidence, Date.now())
    ) {
      gate.retire();
      return reply(response, 404);
    }
    receiving = true;
  }

  let body: string;
  try {
    observation.bodyRead = true;
    body = await readBody(request);
  } catch (error) {
    uploadGate?.retire();
    throw error;
  } finally {
    if (isUpload) receiving = false;
  }
  observation.body = body;
  const emptyRead = method === "GET" && body === "";
  if (
    emptyRead &&
    path === "/" &&
    request.headers["sec-fetch-mode"] === "navigate"
  ) {
    observation.expected = true;
    gate.retire();
    initiatingPage = crypto.randomUUID();
    return reply(
      response,
      200,
      initiatorHtml(initiatingPage),
      "text/html; charset=utf-8",
    );
  }
  if (emptyRead && path === "/receive") {
    observation.expected = true;
    return reply(response, 200, html, "text/html; charset=utf-8");
  }
  if (emptyRead && path === "/favicon.ico") {
    observation.expected = true;
    return reply(response, 204);
  }
  if (emptyRead && serveModule(path, response)) {
    observation.expected = true;
    return;
  }
  if (active) return reply(response, 404);
  active = true;
  try {
    if (!stored && path === "/receipt" && emptyRead) {
      observation.expected = true;
      return reply(response, 404);
    }
    if (!stored && path === "/artifact" && method === "POST" && body === "{}") {
      observation.expected = true;
      return reply(response, 404);
    }
    if (emptyRead && path === "/receipt" && stored) {
      observation.expected = true;
      return reply(response, 200, JSON.stringify(await storage.receipts()));
    }
    if (
      method !== "POST" ||
      request.headers["content-type"] !== "application/json" ||
      path !== (stored ? "/artifact" : "/upload")
    ) {
      return reply(response, 404);
    }

    if (
      isUpload &&
      (!matchesAttempt() ||
        !gate.admit(
          "before-upload",
          sealedIntakeEnabled(),
          evidence,
          Date.now(),
        ))
    ) {
      return reply(response, 404);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(body) as unknown;
    } catch {
      return reply(response, 404);
    }
    if (JSON.stringify(payload) !== body) return reply(response, 404);
    if (!stored) {
      await storage.persist(payload);
      stored = true;
      observation.expected = true;
      return reply(response, 204);
    }
    if (!payload || typeof payload !== "object") return reply(response, 404);
    const { slot, version } = payload as { slot?: unknown; version?: unknown };
    if (
      Object.keys(payload).length !== 2 ||
      (slot !== 1 && slot !== 2) ||
      typeof version !== "string" ||
      !versionId.test(version)
    ) {
      return reply(response, 404);
    }
    observation.expected = true;
    const frame = await storage.release(slot, version);
    return frame
      ? reply(response, 200, frame, "application/octet-stream")
      : reply(response, 404);
  } finally {
    active = false;
  }
}

const server = createServer((request, response) => {
  void handle(request, response).catch(() => reply(response, 500));
});
server.on("clientError", (_error, socket) => {
  observe();
  socket.destroy();
});
server.on("upgrade", (request, socket) => {
  observe(request);
  socket.destroy();
});
server.on("connect", (request, socket) => {
  observe(request);
  socket.destroy();
});

async function start() {
  let startupFailed: "modules" | "control" | "baseline" = "modules";
  try {
    loadVendorModule("/vendor/index.js");
    startupFailed = "control";
    await storage.initialize();
    startupFailed = "baseline";
    await storage.captureBaseline();
    server.listen(0, originHost, () => {
      const listener = server.address();
      check(listener && typeof listener === "object", "No fixture listener.");
      // Hand the controller the fixture's authorization independently of receipts.
      process.send?.({
        port: listener.port,
        authorization: storage.plan,
      });
    });
  } catch {
    process.send?.({ startupFailed });
  }
}
await start();
process.on("message", (message) => {
  // Only the isolated controller can supply synthetic authenticated facts.
  // HTTP requests cannot set the environment, supply observations or select.
  if (!active && !stored) {
    const selection =
      typeof message === "object" &&
      message !== null &&
      "scenario" in message &&
      "pageId" in message
        ? message
        : undefined;
    const scenario = selection?.scenario ?? message;
    switch (scenario) {
      case "default-setting":
      case "invalid-setting":
      case "selection-only":
      case "setting-only":
      case "unqualified-release":
      case "crossed-plan":
      case "qualified": {
        if (!initiatingPage || selection?.pageId !== initiatingPage) {
          process.send?.({ selectionDenied: true });
          break;
        }
        const selectedVersion =
          scenario === "crossed-plan" ? crypto.randomUUID() : sourceVersionId;
        const candidate = fixtureIntakeEvidence(
          { ...scope, attemptId: crypto.randomUUID() },
          documentId,
          selectedVersion,
          storage.plan.map((artifact) => ({
            ...artifact,
            context: { ...artifact.context, sourceVersionId: selectedVersion },
          })),
          Date.now(),
        );
        gate.retire();
        scope = candidate.selection.scope;
        selectedPage = initiatingPage;
        gate = createSealedIntakeGate(scope, storage.plan);
        if (scenario === "default-setting") {
          delete env.SIGNING_SEALED_INTAKE_ENABLED;
        } else {
          const settings: Record<string, string> = {
            "invalid-setting": "true",
            "selection-only": "0",
          };
          env.SIGNING_SEALED_INTAKE_ENABLED = settings[scenario] ?? "1";
        }
        evidence = {
          ...candidate,
          selection:
            scenario === "setting-only" ? undefined : candidate.selection,
          release:
            scenario === "unqualified-release" ? undefined : candidate.release,
        };
        process.send?.({ evidence, scope });
        break;
      }
      case "refresh-observations": {
        const current = evidence;
        if (!current?.release || !current.administrator) break;
        const observedAt = Date.now();
        const timing = { observedAt, expiresAt: observedAt + 60_000 };
        evidence = {
          ...current,
          release: { ...current.release, ...timing },
          browser: { ...current.browser, ...timing },
          custody: { ...current.custody, ...timing },
          administrator: { ...current.administrator, ...timing },
          draft: { ...current.draft, ...timing },
        };
        process.send?.({ evidence });
        break;
      }
      case "revoke-scope":
      case "change-plan": {
        const current = evidence;
        if (!current) break;
        evidence =
          message === "revoke-scope"
            ? { ...current, administrator: undefined }
            : {
                ...current,
                draft: {
                  ...current.draft,
                  review: {
                    ...current.draft.review,
                    plan: {
                      ...current.draft.review.plan,
                      documents: [{ id: documentId, pageCount: 2 }],
                    },
                  },
                },
              };
        process.send?.({ evidence });
        break;
      }
    }
  }
  if (message === "traffic") process.send?.({ observed });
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
