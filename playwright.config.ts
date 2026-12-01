import { defineConfig } from "@playwright/test";

const webUrl = "http://127.0.0.1:3400";
const workerUrl = "http://127.0.0.1:3401";

export default defineConfig({
  testDir: "./apps/web/e2e",
  use: {
    baseURL: webUrl,
  },
  webServer: [
    {
      command: "pnpm --filter @opencharter/web dev --port 3400",
      url: `${webUrl}/api/health`,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
    {
      command: "pnpm --filter @opencharter/worker start",
      env: { WORKER_HEALTH_PORT: "3401" },
      url: `${workerUrl}/health`,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
  ],
});
