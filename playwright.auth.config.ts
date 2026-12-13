import { defineConfig } from "@playwright/test";
import { authBrowserSettings } from "./apps/web/e2e/auth-environment";

const webUrl = "http://127.0.0.1:3400";
const { api, anonKey, smtpPort } = authBrowserSettings();
const production = process.env.OPENCHARTER_AUTH_BROWSER_PRODUCTION === "1";

export default defineConfig({
  testDir: "./apps/web/e2e",
  testMatch: [
    "**/auth.spec.ts",
    "**/workspace.spec.ts",
    "**/directory.spec.ts",
    "**/vault.spec.ts",
  ],
  metadata: { production },
  use: {
    baseURL: webUrl,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: {
    // Build without any Supabase settings and use the disposable project at runtime.
    command: production
      ? "NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY= pnpm --filter @opencharter/web build && pnpm --filter @opencharter/web start --hostname 127.0.0.1"
      : "pnpm dev --filter @opencharter/web",
    timeout: production ? 120_000 : 60_000,
    env: {
      APP_URL: webUrl,
      PORT: "3400",
      NEXT_PUBLIC_SUPABASE_URL: api,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
      SUPABASE_SERVICE_ROLE_KEY: "",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: smtpPort,
      SMTP_FROM: "opencharter@example.test",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
    },
    stdout: "ignore",
    stderr: "ignore",
    url: `${webUrl}/api/health`,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
