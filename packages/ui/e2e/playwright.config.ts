import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3416";

export default defineConfig({
  testDir: ".",
  use: { baseURL },
  webServer: {
    command: "vite --config vite.config.ts --bypass-lock",
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    url: baseURL,
  },
});
