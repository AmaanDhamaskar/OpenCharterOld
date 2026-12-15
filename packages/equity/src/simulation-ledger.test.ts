import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import manifest from "../test/fixtures/lumen-labs-ocf/manifest.json";
import {
  SCENARIO_ENGINE_VERSION,
  type SimulationEnvelope,
} from "./scenario-input.ts";
import { simulateScenario } from "./simulation.ts";

const records = Object.freeze([
  manifest.issuer,
  ...[
    "financings",
    "stakeholders",
    "stock-classes",
    "stock-legend-templates",
    "stock-plans",
    "transactions",
    "valuations",
    "vesting-terms",
  ].flatMap((name) => {
    const file = new URL(
      "../test/fixtures/lumen-labs-ocf/" + name + ".json",
      import.meta.url,
    );
    const packet = JSON.parse(readFileSync(file, "utf8")) as {
      items: unknown[];
    };
    return packet.items;
  }),
]);

function confirmed(): SimulationEnvelope {
  return {
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs: {
      currency: "USD",
      baseline: {
        kind: "ledger",
        revision: "17",
        asOf: manifest.as_of,
        pool: {
          kind: "plan",
          planId: "lumen-plan",
          holderId: "simulation-reserve",
          classId: "lumen-common",
        },
      },
      financing: {
        kind: "safes",
        pool: { kind: "fixed", timing: "pre-money", increaseShares: "10000" },
        includeSafeConversions: true,
        round: {
          classId: "new-financing-class",
          valuation: { basis: "pre-money", amount: "15000000" },
          baseCash: "5000000",
          checks: [],
          remainderHolderId: "round-buyer",
        },
        instruments: [
          { key: "a", purchaseAmount: "200000", valuation: "4000000" },
          { key: "b", purchaseAmount: "800000", valuation: "8000000" },
        ].map(({ key, purchaseAmount, valuation }) => ({
          currency: "USD",
          holderId: "lumen-holder-safe-" + key,
          capClassId: "new-safe-class-" + key,
          safe: {
            id: "lumen-security-safe-" + key,
            purchaseAmount,
            terms: {
              cap: {
                valuation,
                basis: "post-money",
                poolIncreaseIncludedShares: "0",
              },
              discountRate: null,
            },
            mfn: null,
          },
        })),
        rounding: "floor",
        tieBreak: "cap",
      },
    },
  };
}

it("derives exact outstanding stock from an approved opening", () => {
  const input = confirmed();
  const original = JSON.stringify(records);
  const outcome = simulateScenario(input, { records, revision: "17" });
  if (!outcome.ok) throw new Error(outcome.message);
  const result = outcome.value;
  expect(result.baseline.source).toMatchObject({
    kind: "ledger",
    revision: "17",
  });
  expect(result.baseline.grantedShares).toBe("300000");
  const principals = result.baseline.unpricedInstruments?.map(
    ({ principal }) => principal,
  );
  expect(principals).toEqual([
    { amount: "200000", currency: "USD" },
    { amount: "800000", currency: "USD" },
  ]);
  expect(result.ownership.before).toMatchObject({
    fullyDilutedShares: "10000000",
    availablePool: { shares: "450000" },
  });
  const common = result.outstanding.find(
    ({ classId }) => classId === "lumen-common",
  );
  expect(common).toEqual({
    classId: "lumen-common",
    shares: "9250000",
    reportingShares: "9250000",
  });
  expect(result.ownership.after.availablePool.shares).toBe("460000");
  const reordered = { records: [...records].reverse(), revision: "17" };
  expect(simulateScenario(input, reordered)).toEqual(outcome);
  expect(JSON.stringify(records)).toBe(original);
});

it("denies mismatched ledger revisions and instruments", () => {
  const input = confirmed();
  const ledger = { records, revision: "17" };
  expect(simulateScenario(input)).toMatchObject({
    ok: false,
    code: "invalid_scenario_terms",
  });
  expect(simulateScenario(input, { ...ledger, revision: "18" })).toMatchObject({
    ok: false,
    code: "invalid_scenario_terms",
  });
  const financing = input.inputs.financing;
  if (financing.kind !== "safes") throw new Error("Expected SAFE terms");
  financing.instruments[0].currency = "CAD";
  expect(simulateScenario(input, ledger)).toMatchObject({
    ok: false,
    message: "All scenario money must use one currency",
  });
  financing.instruments[0].currency = "USD";
  financing.instruments[0].safe.purchaseAmount = "200001";
  expect(simulateScenario(input, ledger)).toMatchObject({
    ok: false,
    code: "invalid_scenario_terms",
  });
  financing.instruments.pop();
  expect(simulateScenario(input, ledger).ok).toBe(false);
});

it("matches confirmed decimals to fractional ledger principal", () => {
  const input = confirmed();
  const financing = input.inputs.financing;
  if (financing.kind !== "safes") throw new Error("Expected SAFE terms");
  financing.instruments[0].safe.purchaseAmount = "200000.50";
  const revised = records.map((record) => {
    const source = record as { security_id?: string };
    if (source.security_id !== "lumen-security-safe-a") return record;
    return {
      ...source,
      investment_amount: { amount: "200000.50", currency: "USD" },
    };
  });
  const outcome = simulateScenario(input, { records: revised, revision: "17" });
  if (!outcome.ok) throw new Error(outcome.message);
  expect(outcome.value.baseline.unpricedInstruments?.[0].principal.amount).toBe(
    "400001/2",
  );
});

it("denies a ledger source accessor without exposing its content", () => {
  let accessed = false;
  const ledger = {
    revision: "17",
    get records() {
      accessed = true;
      throw new TypeError("fictional private annotation");
    },
  };
  expect(simulateScenario(confirmed(), ledger)).toEqual({
    ok: false,
    code: "invalid_scenario_terms",
    message: "Supply the exact confirmed ledger revision",
  });
  expect(accessed).toBe(false);
});
