import { agentHistoryPath } from "@opencharter/core";
import {
  createServer,
  type RequestListener,
  type ServerResponse,
} from "node:http";
import { Socket } from "node:net";
import { historyHeaderCountCeiling } from "./agent/history/http-request.ts";
import {
  createAgentHistoryRoute,
  type AgentHistoryRouteOptions,
} from "./agent/history/http.ts";
import {
  agentRunPath,
  createAgentRunRoute,
  type AgentRouteOptions,
} from "./agent/http/route.ts";
import { createEquityRoute, type EquityRouteOptions } from "./equity.ts";
import {
  createHolderRoute,
  isHolderPath,
  type HolderRouteOptions,
} from "./holder.ts";
import {
  failPrivateRequest,
  privateRequestDeadlineMs,
} from "./private-http.ts";
import {
  createScenarioSaveRoute,
  scenarioSavePath,
  type ScenarioSaveRouteOptions,
} from "./scenario-save-route.ts";
import { createVaultRoute, type VaultRouteOptions } from "./vault.ts";

const parserFailures = new Map([
  ["ERR_HTTP_REQUEST_TIMEOUT", "408 Request Timeout"],
  ["HPE_CHUNK_EXTENSIONS_OVERFLOW", "413 Payload Too Large"],
  ["HPE_HEADER_OVERFLOW", "431 Request Header Fields Too Large"],
]);

export function createHealthServer(
  options: VaultRouteOptions = {},
  equityOptions: EquityRouteOptions = {},
  holderOptions: HolderRouteOptions = {},
  scenarioOptions: ScenarioSaveRouteOptions = {},
  agentOptions: AgentRouteOptions = {},
  historyOptions: AgentHistoryRouteOptions = {},
) {
  const vault = createVaultRoute(options);
  const equity = createEquityRoute(equityOptions);
  const holder = createHolderRoute(holderOptions);
  const scenarioSave = createScenarioSaveRoute(scenarioOptions);
  const agentRun = createAgentRunRoute(agentOptions);
  const agentHistory = createAgentHistoryRoute(historyOptions);
  const responses = new WeakMap<Socket, ServerResponse>();
  const trackResponse: RequestListener = ({ socket }, response) => {
    responses.set(socket, response);
    response.once("finish", () => {
      if (responses.get(socket) === response) responses.delete(socket);
    });
  };
  const serve: RequestListener = (request, response) => {
    const path = request.url?.split("?", 1)[0];
    if (request.httpVersion === "1.1" && request.headers.host === undefined) {
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Content-Length", "0");
      failPrivateRequest(response, 400);
      return;
    }

    if (isHolderPath(path)) {
      void holder(request, response, path);
      return;
    }
    if (path === "/equity") {
      void equity(request, response);
      return;
    }
    if (path === scenarioSavePath) {
      void scenarioSave(request, response);
      return;
    }
    if (path === agentRunPath) {
      void agentRun(request, response);
      return;
    }
    if (path === agentHistoryPath) {
      void agentHistory(request, response);
      return;
    }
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
      requireHostHeader: false,
      headersTimeout: 10_000,
      requestTimeout: privateRequestDeadlineMs,
      connectionsCheckingInterval: 1_000,
    },
    serve,
  );
  server.timeout = 30_000;
  server.maxHeadersCount = historyHeaderCountCeiling;
  server.prependListener("request", trackResponse);
  server.on("checkContinue", (request, response) => {
    trackResponse(request, response);
    const path = request.url?.split("?", 1)[0];
    if (
      request.headers.host !== undefined &&
      path !== "/vault" &&
      path !== "/equity" &&
      path !== scenarioSavePath &&
      path !== agentRunPath &&
      path !== agentHistoryPath &&
      !isHolderPath(path)
    )
      response.writeContinue();
    serve(request, response);
  });
  server.on("checkExpectation", (request, response) => {
    trackResponse(request, response);
    const path = request.url?.split("?", 1)[0];
    if (
      request.headers.host === undefined ||
      path === "/equity" ||
      path === scenarioSavePath ||
      path === agentRunPath ||
      path === agentHistoryPath ||
      isHolderPath(path)
    )
      serve(request, response);
    else response.writeHead(417).end();
  });
  server.on("clientError", (error: NodeJS.ErrnoException, socket) => {
    if (
      !(socket instanceof Socket) ||
      !socket.writable ||
      error.code === "ECONNRESET"
    ) {
      socket.destroy();
      return;
    }

    // A parser failure can use the socket when there is no pending exchange
    // or the failure belongs to the current, unanswered upload.
    const response = responses.get(socket);
    if (
      response &&
      (response.socket !== socket ||
        response.headersSent ||
        response.req.complete)
    ) {
      socket.destroy();
      return;
    }

    const status = parserFailures.get(error.code ?? "") ?? "400 Bad Request";
    socket.end(
      [
        "HTTP/1.1 " + status,
        "Connection: close",
        "Cache-Control: no-store",
        "Content-Length: 0",
        "",
        "",
      ].join("\r\n"),
    );
    socket.destroySoon();
  });
  return server;
}
