import { defineConfig } from "@playwright/test";

const webPort = 3400;
const webUrl = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: "./apps/web/e2e",
  testMatch: [
    "**/health.spec.ts",
    "**/signing-guest-shell.spec.ts",
    "**/signing-field-placement.spec.ts",
  ],
  use: {
    baseURL: webUrl,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: {
    // Playwright merges webServer.env with its own environment. Clear it
    // before Node starts so caller-supplied startup options cannot take effect.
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
      "node scripts/test-browser-health.mjs",
    ].join(" "),
    // Readiness must come from this launch, even if a stale server responds.
    wait: { stdout: /^Health smoke servers ready$/m },
    timeout: 180_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
