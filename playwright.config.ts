import { defineConfig } from "@playwright/test";

const webPort = 3400;
const webUrl = `http://127.0.0.1:${webPort}`;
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
      // Playwright merges webServer.env with its own environment. Clear it
      // before running pnpm so Next.js and its launcher share the allowlist.
      command: [
        "exec env -i",
        'PATH="$PATH"',
        'HOME="$HOME"',
        'TMPDIR="$TMPDIR"',
        'LANG="$LANG"',
        'LC_ALL="$LC_ALL"',
        "DO_NOT_TRACK=1",
        "NEXT_TELEMETRY_DISABLED=1",
        "SUPABASE_TELEMETRY_DISABLED=1",
        "TURBO_TELEMETRY_DISABLED=1",
        `APP_URL=${webUrl}`,
        `PORT=${webPort}`,
        "NEXT_PUBLIC_SUPABASE_URL=",
        "NEXT_PUBLIC_SUPABASE_ANON_KEY=",
        "SUPABASE_SERVICE_ROLE_KEY=",
        "SMTP_HOST=",
        "SMTP_PORT=",
        "SMTP_FROM=",
        "SMTP_USER=",
        "SMTP_PASSWORD=",
        "pnpm --filter @opencharter/web dev",
      ].join(" "),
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
