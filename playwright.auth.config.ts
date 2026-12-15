import { defineConfig } from "@playwright/test";
import { authBrowserSettings } from "./apps/web/e2e/auth-environment";

const webUrl = "http://127.0.0.1:3400";
const { production, worker, extractionCompanyId } = authBrowserSettings();

export default defineConfig({
  testDir: "./apps/web/e2e",
  testMatch: [
    "**/auth.spec.ts",
    "**/workspace.spec.ts",
    "**/directory.spec.ts",
    "**/obligations.spec.ts",
    "**/scenario-share.spec.ts",
    "**/vault.spec.ts",
    ...(worker ? ["**/*.vault-worker.spec.ts"] : []),
    ...(extractionCompanyId ? ["**/*.vault-extraction.spec.ts"] : []),
  ],
  metadata: { production },
  use: {
    baseURL: webUrl,
    ...(worker ? { acceptDownloads: false } : {}),
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});
