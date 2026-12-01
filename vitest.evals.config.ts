import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/agent/**/evals/**/*.{test,spec}.{ts,tsx,mts,cts}",
      "packages/agent/**/*.eval.{ts,tsx,mts,cts}",
      "packages/agent/**/*.eval.{test,spec}.{ts,tsx,mts,cts}",
    ],
  },
});
