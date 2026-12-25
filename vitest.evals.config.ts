import process from "node:process";
import { defineConfig } from "vitest/config";
import type { Reporter } from "vitest/node";

export const requiredCases = [
  "source-user",
  "source-email",
  "source-upload",
  "source-web",
  "source-tool_result",
  "source-mcp",
  "reply-scope",
  "reply-effect",
  "reply-citation",
  "budget-denial",
  "approval-unrecorded",
  "approval-revoked",
  "approval-recorded",
  "lumen-answer",
  "lumen-incomplete",
  "vault-document",
  "vault-privileged",
  "extraction-source",
  "extraction-forgery",
  "deadline-fallback",
  "deadline-private",
] as const;

type CaseResult = {
  name: string;
  state: string;
  mode: string;
  expectedFailure?: boolean;
};

export function incompleteCases(cases: readonly CaseResult[]) {
  return requiredCases.filter((name) => {
    const matches = cases.filter((test) => test.name === name);
    return (
      matches.length !== 1 ||
      matches[0].state !== "passed" ||
      matches[0].mode !== "run" ||
      matches[0].expectedFailure === true
    );
  });
}

const reporter: Reporter = {
  onTestRunEnd(modules, errors, reason) {
    const cases = modules.flatMap((module) =>
      Array.from(module.children.allTests(), (test) => ({
        name: test.name,
        state: test.result().state,
        mode: test.options.mode,
        expectedFailure: test.options.fails,
      })),
    );
    const incomplete = incompleteCases(cases);
    if (incomplete.length || errors.length || reason !== "passed") {
      process.exitCode = 1;
      process.stderr.write("Offline agent evaluations failed.\n");
      if (incomplete.length) {
        process.stderr.write(`Required cases: ${incomplete.join(", ")}\n`);
      }
    } else {
      process.stdout.write(
        `Offline agent evaluations passed (${requiredCases.length} cases).\n`,
      );
    }
  },
};

export default defineConfig({
  test: {
    include: ["packages/agent/evals/**/*.eval.test.ts"],
    reporters: [reporter],
    setupFiles: ["packages/agent/evals/offline-setup.ts"],
    silent: true,
    allowOnly: false,
    passWithNoTests: false,
  },
});
