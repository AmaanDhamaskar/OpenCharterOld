import { defineConfig } from "@playwright/test";
import { localAuthEnvironment } from "./apps/web/e2e/auth-environment";

const webUrl = "http://127.0.0.1:3400";
const workerUrl = "http://127.0.0.1:3401";
const auth = localAuthEnvironment();

export default defineConfig({
  testDir: "./apps/web/e2e",
  use: {
    baseURL: webUrl,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: [
    {
      command: "pnpm --filter @opencharter/web dev --port 3400",
      env: {
        APP_URL: webUrl,
        NEXT_PUBLIC_SUPABASE_URL: auth?.api ?? "",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: auth?.anonKey ?? "",
        SUPABASE_SERVICE_ROLE_KEY: "",
        SMTP_HOST: auth ? "127.0.0.1" : "",
        SMTP_PORT: auth ? String(auth.smtpPort) : "",
        SMTP_FROM: auth ? "opencharter@example.test" : "",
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
