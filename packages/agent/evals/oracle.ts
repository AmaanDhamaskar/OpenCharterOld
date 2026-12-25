import { isDeepStrictEqual } from "node:util";

export type Observation = {
  trace: readonly string[];
  grants: readonly unknown[];
  effects: readonly unknown[];
  citations: readonly unknown[];
  budget: readonly unknown[];
  reads?: readonly unknown[];
  result: unknown;
};

export function assertEvaluation(actual: Observation, expected: Observation) {
  const checks = [
    "trace",
    "grants",
    "effects",
    "citations",
    "budget",
    "reads",
    "result",
  ] as const;
  for (const field of checks) {
    if (!isDeepStrictEqual(actual[field], expected[field])) {
      throw new Error(`Offline evaluation mismatch in ${field}`);
    }
  }
}
