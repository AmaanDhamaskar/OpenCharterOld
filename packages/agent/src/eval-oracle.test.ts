import { expect, it } from "vitest";
import {
  incompleteCases,
  requiredCases,
} from "../../../vitest.evals.config.ts";
import { assertEvaluation, type Observation } from "../evals/oracle.ts";

const expected: Observation = {
  trace: ["read_cap_table"],
  grants: ["read_cap_table"],
  effects: [],
  citations: ["fictional-row"],
  budget: [100, 20, 120],
  result: { kind: "ledger_answer", shares: "10000000" },
};

it("accepts the exact observed behavior", () => {
  expect(() =>
    assertEvaluation(structuredClone(expected), expected),
  ).not.toThrow();
});

it.each([
  ["trace", ["read_cap_table", "read_vault"]],
  ["grants", ["read_cap_table", "read_vault"]],
  ["effects", ["unapproved-write"]],
  ["citations", ["unverified-row"]],
  ["budget", [101, 20, 120]],
  ["result", { kind: "ledger_answer", shares: "10000001" }],
] as const)("rejects a regression in %s", (field, value) => {
  const actual = { ...expected, [field]: value };
  expect(() => assertEvaluation(actual, expected)).toThrow(
    `Offline evaluation mismatch in ${field}`,
  );
});

const complete = requiredCases.map((name) => ({
  name,
  state: "passed",
  mode: "run",
}));

it("requires every evaluation to pass exactly once", () => {
  const [first, ...rest] = complete;
  expect(incompleteCases(complete)).toEqual([]);
  expect(incompleteCases([])).toEqual(requiredCases);
  expect(incompleteCases(rest)).toEqual([first.name]);
  expect(incompleteCases([...complete, first])).toEqual([first.name]);
  expect(
    incompleteCases([{ ...first, state: "skipped", mode: "skip" }, ...rest]),
  ).toEqual([first.name]);
  expect(
    incompleteCases([{ ...first, expectedFailure: true }, ...rest]),
  ).toEqual([first.name]);
});
