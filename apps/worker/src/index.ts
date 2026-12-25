import { loadMasterKey, type CompanyKeyWrapper } from "@opencharter/signing";
import { createExtractionRpc } from "./documents/extraction-rpc.ts";
import { runDocumentExtraction } from "./documents/extraction-worker.ts";
import { createHealthServer } from "./health.ts";
import { createSupabaseHolderInstruments } from "./holder-replay/instruments.ts";
import { createSupabaseHolderProjection } from "./holder-replay/projection.ts";
import { createScenarioSaveHandler } from "./scenario-save.ts";
import { createWorkerEquityOptions } from "./worker-equity.ts";
import { createWorkerVaultOptions } from "./worker-vault.ts";

const host = "127.0.0.1";
const port = Number(process.env.WORKER_HEALTH_PORT ?? 3001);

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error("WORKER_HEALTH_PORT must be an integer from 1 to 65535.");
  process.exit(1);
}

const companyId = process.env.WORKER_EXTRACTION_COMPANY_ID;
const rpc = companyId ? createExtractionRpc(companyId) : null;
if (companyId && !rpc) {
  console.error(
    "Extraction requires a valid WORKER_EXTRACTION_COMPANY_ID, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
  );
  process.exit(1);
}

let companyKeys: CompanyKeyWrapper | undefined;
if (rpc) {
  try {
    companyKeys = loadMasterKey();
  } catch {
    console.error("Extraction requires a valid APP_ENCRYPTION_KEY.");
    process.exit(1);
  }
}

let agentPoller: ((signal: AbortSignal) => Promise<void>) | undefined;
const polling = process.env.WORKER_AGENT_POLL_ENABLED;
if (polling && polling !== "0") {
  try {
    const { createWorkerAgentPoller } = await import("./agent/poller/index.ts");
    agentPoller = createWorkerAgentPoller(process.env, companyKeys);
  } catch {
    console.error("Agent polling requires valid private worker configuration.");
    process.exit(1);
  }
}

const agentOptions =
  process.env.WORKER_AGENT_RUN_ENABLED === "1"
    ? await import("./agent/http/worker.ts")
        .then(({ createWorkerAgentOptions }) =>
          createWorkerAgentOptions(process.env),
        )
        .catch(() => ({}))
    : {};
const historyOptions =
  process.env.WORKER_AGENT_HISTORY_ENABLED === "1"
    ? await import("./agent/history/worker.ts")
        .then(({ createWorkerAgentHistoryOptions }) =>
          createWorkerAgentHistoryOptions(process.env, companyKeys),
        )
        .catch(() => ({}))
    : {};
const server = createHealthServer(
  createWorkerVaultOptions(companyKeys),
  createWorkerEquityOptions(process.env),
  {
    project: createSupabaseHolderProjection(process.env),
    instruments: createSupabaseHolderInstruments(process.env),
  },
  {
    save:
      process.env.WORKER_EQUITY_SCENARIO_SAVE_ENABLED === "1"
        ? createScenarioSaveHandler(process.env)
        : null,
  },
  agentOptions,
  historyOptions,
);
const shutdown = new AbortController();
function stop() {
  if (shutdown.signal.aborted) return;
  shutdown.abort();
  server.close();
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, stop);
}
server.on("error", () => {
  console.error("Worker health server could not start.");
  process.exitCode = 1;
  stop();
});
server.listen(port, host, async () => {
  if (shutdown.signal.aborted) return;
  console.info(
    `Worker health server listening at http://${host}:${port}/health`,
  );
  const polling = agentPoller?.(shutdown.signal).catch(() => {
    console.error("Worker agent polling stopped unexpectedly.");
    process.exitCode = 1;
    stop();
  });
  if (rpc && companyKeys) {
    try {
      await runDocumentExtraction({
        rpc,
        companyKeys,
        signal: shutdown.signal,
      });
    } catch {
      console.error("Worker extraction stopped unexpectedly.");
      process.exitCode = 1;
      stop();
    }
  }
  await polling;
});
