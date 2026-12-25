import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{apps,packages,scripts}/**/*.{test,spec}.{ts,tsx,mts,cts}"],
    exclude: [
      ...configDefaults.exclude,
      "**/e2e/**",
      "**/evals/**",
      "**/*.eval.{test,spec}.{ts,tsx,mts,cts}",
    ],
  },
});
