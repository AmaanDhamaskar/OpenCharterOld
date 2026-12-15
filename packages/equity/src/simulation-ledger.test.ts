import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import manifest from "../test/fixtures/lumen-labs-ocf/manifest.json";
import history from "../test/golden/class-history.json";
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

it("uses the inclusive approved opening cutoff for note conversion", () => {
  const input: SimulationEnvelope = {
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs: {
      currency: "USD",
      baseline: {
        kind: "ledger",
        revision: "17",
        asOf: "2024-03-16",
        pool: {
          kind: "existing-class",
          holderId: "simulation-reserve",
          classId: "lumen-common",
        },
      },
      financing: {
        kind: "notes",
        pricingBasis: "independent-of-notes",
        conversionDate: "2024-03-15",
        pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
        round: {
          classId: "new-financing-class",
          valuation: { basis: "pre-money", amount: "9175000" },
          baseCash: "1",
          checks: [],
          remainderHolderId: "round-buyer",
        },
        notes: [
          {
            noteId: "lumen-security-bridge-note",
            holderId: "lumen-holder-bridge",
            classId: "new-note-class",
            terms: {
              principal: { amount: "100000", currency: "USD" },
              annualRate: "0.06",
              accrualStart: "2024-03-15",
              dayCount: { convention: "ACTUAL_365" },
              accrual: { method: "SIMPLE" },
              interestTreatment: "convert",
              cap: null,
              discountRate: null,
              priceChoice: "round",
              shareRounding: "floor",
            },
          },
        ],
      },
    },
  };
  const ledger = { records, revision: "17" };
  expect(simulateScenario(input, ledger)).toEqual({
    ok: false,
    code: "invalid_scenario_terms",
    message: "Note conversion cannot precede the approved opening cutoff",
  });

  const { financing } = input.inputs;
  if (financing.kind !== "notes") throw new Error("Expected note terms");
  // The round price is $1 and the note accrues $6,000 / 365 per day.
  for (const [date, shares] of [
    ["2024-03-16", "100016"],
    ["2024-03-17", "100032"],
  ]) {
    financing.conversionDate = date;
    expect(simulateScenario(input, ledger)).toMatchObject({
      ok: true,
      value: {
        financing: { conversion: { convertedShares: shares } },
      },
    });
  }
});

it("enforces recorded exit class kinds even at a one-to-one ratio", () => {
  const [issuer, common, preferred] = history.records;
  const [right] = preferred.conversion_rights ?? [];
  const preferredClass = {
    ...preferred,
    conversion_rights: [
      {
        ...right,
        conversion_mechanism: {
          ...right.conversion_mechanism,
          ratio: { numerator: "1", denominator: "1" },
        },
      },
    ],
  };
  const holder = {
    id: "holder",
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: "Fictional holder" },
  };
  const asOf = "2024-03-01";
  const openingStock = [
    { classId: common.id, quantity: "100" },
    { classId: preferred.id, quantity: "10" },
  ].map(({ classId, quantity }) => ({
    id: "issue-" + classId,
    object_type: "TX_STOCK_ISSUANCE",
    security_id: "security-" + classId,
    custom_id: classId,
    stakeholder_id: holder.id,
    stock_class_id: classId,
    date: asOf,
    quantity,
    share_price: { amount: "2", currency: "USD" },
    security_law_exemptions: [],
    stock_legend_ids: [],
  }));
  const ledger = {
    revision: "17",
    records: [issuer, common, preferredClass, holder, ...openingStock],
  };
  const exit: NonNullable<SimulationEnvelope["inputs"]["exit"]> = {
    proceeds: { currency: "USD", amount: "15" },
    payoutScale: 2,
    classes: [
      { classId: common.id, kind: "common" },
      {
        classId: preferred.id,
        kind: "preferred",
        preferred: {
          issuePrice: { currency: "USD", amount: "2" },
          seniority: "2",
          preferenceMultiple: "1",
          participation: "none",
          conversionAllowed: true,
          election: "retain",
        },
      },
    ],
  };
  const input: SimulationEnvelope = {
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs: {
      currency: "USD",
      baseline: {
        kind: "ledger",
        revision: ledger.revision,
        asOf,
        pool: {
          kind: "existing-class",
          holderId: "simulation-reserve",
          classId: common.id,
        },
      },
      financing: {
        kind: "priced",
        pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
        round: {
          classId: common.id,
          valuation: { basis: "pre-money", amount: "110" },
          baseCash: "1",
          checks: [],
          remainderHolderId: "round-buyer",
        },
      },
      exit,
    },
  };
  expect(simulateScenario(input, ledger)).toMatchObject({
    ok: true,
    value: {
      outstanding: [
        { classId: common.id, shares: "101", reportingShares: "101" },
        { classId: preferred.id, shares: "10", reportingShares: "10" },
      ],
      waterfall: {
        allocations: [
          { classId: common.id, payoutDisplay: "0.00" },
          { classId: preferred.id, payoutDisplay: "15.00" },
        ],
      },
    },
  });

  const preferredTerms = exit.classes[1];
  exit.classes[1] = { classId: preferred.id, kind: "common" };
  const mismatch = {
    ok: false,
    code: "invalid_scenario_terms",
    message: "Exit class kind must match the approved opening",
  };
  expect(simulateScenario(input, ledger)).toEqual(mismatch);

  exit.classes[1] = preferredTerms;
  exit.classes[0] = { ...preferredTerms, classId: common.id };
  expect(simulateScenario(input, ledger)).toEqual(mismatch);
});
