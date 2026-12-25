import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Resolve the real guard through Vitest so its startup read can be mocked.
    alias: {
      "@opencharter/core/server/agent-network-diagnostics": fileURLToPath(
        new URL(
          "./packages/core/src/agent-network-diagnostics.ts",
          import.meta.url,
        ),
      ),
    },
    server: {
      deps: {
        inline: [/[/\\]core[/\\]src[/\\]agent-network-diagnostics\.ts$/],
      },
    },
    include: ["{apps,packages,scripts}/**/*.{test,spec}.{ts,tsx,mts,cts}"],
    exclude: [
      ...configDefaults.exclude,
      "**/e2e/**",
      "**/evals/**",
      "**/*.eval.{test,spec}.{ts,tsx,mts,cts}",
    ],
  },
});
