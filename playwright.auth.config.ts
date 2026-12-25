import { defineConfig } from "@playwright/test";
import { authBrowserSettings } from "./apps/web/e2e/auth-environment";

const webUrl = "http://127.0.0.1:3400";
const { production, withVault, extractionCompanyId } = authBrowserSettings();

export default defineConfig({
  testDir: "./apps/web/e2e",
  testMatch: [
    "**/auth.spec.ts",
    "**/workspace.spec.ts",
    "**/assistant.spec.ts",
    "**/closure-proposal.vault-worker.spec.ts",
    "**/directory.spec.ts",
    "**/obligations.spec.ts",
    "**/findings.spec.ts",
    "**/scenario-share.spec.ts",
    "**/vault.spec.ts",
    "**/*.equity.spec.ts",
    ...(withVault ? ["**/*.vault-worker.spec.ts"] : []),
    ...(extractionCompanyId ? ["**/*.vault-extraction.spec.ts"] : []),
  ],
  metadata: { production },
  use: {
    baseURL: webUrl,
    acceptDownloads: false,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});
