import { defineConfig } from "@playwright/test";

const webUrl = "http://127.0.0.1:3400";
const workerUrl = "http://127.0.0.1:3401";

export default defineConfig({
  testDir: "./apps/web/e2e",
  testMatch: "**/health.spec.ts",
  use: {
    baseURL: webUrl,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: [
    {
      command: "pnpm --filter @opencharter/web dev",
      env: {
        APP_URL: webUrl,
        PORT: "3400",
        NEXT_PUBLIC_SUPABASE_URL: "",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
        SUPABASE_SERVICE_ROLE_KEY: "",
        SMTP_HOST: "",
        SMTP_PORT: "",
        SMTP_FROM: "",
        SMTP_USER: "",
        SMTP_PASSWORD: "",
      },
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
