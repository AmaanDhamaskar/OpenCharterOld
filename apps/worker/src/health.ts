import { createServer, type RequestListener } from "node:http";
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
import { privateRequestDeadlineMs } from "./private-http.ts";
import {
  createScenarioSaveRoute,
  scenarioSavePath,
  type ScenarioSaveRouteOptions,
} from "./scenario-save-route.ts";
import { createVaultRoute, type VaultRouteOptions } from "./vault.ts";

export function createHealthServer(
  options: VaultRouteOptions = {},
  equityOptions: EquityRouteOptions = {},
  holderOptions: HolderRouteOptions = {},
  scenarioOptions: ScenarioSaveRouteOptions = {},
  agentOptions: AgentRouteOptions = {},
) {
  const vault = createVaultRoute(options);
  const equity = createEquityRoute(equityOptions);
  const holder = createHolderRoute(holderOptions);
  const scenarioSave = createScenarioSaveRoute(scenarioOptions);
  const agentRun = createAgentRunRoute(agentOptions);
  const serve: RequestListener = (request, response) => {
    const path = request.url?.split("?", 1)[0];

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
      requestTimeout: privateRequestDeadlineMs,
      connectionsCheckingInterval: 1_000,
    },
    serve,
  );
  server.timeout = 30_000;
  server.on("checkContinue", (request, response) => {
    const path = request.url?.split("?", 1)[0];
    if (
      path !== "/vault" &&
      path !== "/equity" &&
      path !== scenarioSavePath &&
      path !== agentRunPath &&
      !isHolderPath(path)
    )
      response.writeContinue();
    serve(request, response);
  });
  server.on("checkExpectation", (request, response) => {
    const path = request.url?.split("?", 1)[0];
    if (
      path === "/equity" ||
      path === scenarioSavePath ||
      path === agentRunPath ||
      isHolderPath(path)
    )
      serve(request, response);
    else response.writeHead(417).end();
  });
  return server;
}
