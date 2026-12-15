import { expect, it } from "vitest";
import noteGoldens from "../test/golden/note-ownership.json";
import poolGoldens from "../test/golden/pool-financing.json";
import {
  parseSimulationEnvelope,
  SCENARIO_ENGINE_VERSION,
  type SimulationEnvelope,
  type SimulationInputs,
} from "./scenario-input.ts";
import { compareSimulatedOwnership, simulateScenario } from "./simulation.ts";

type Hypothetical = Extract<
  SimulationInputs["baseline"],
  { kind: "hypothetical" }
>;

function opening(founder: string, reserve: string, shared = "0"): Hypothetical {
  const common = (BigInt(founder) + BigInt(shared)).toString();
  return {
    kind: "hypothetical",
    basisClassId: "common",
    fullyDilutedShares: (BigInt(common) + BigInt(reserve)).toString(),
    holders: [
      { id: "founder", shares: founder },
      { id: "shared", shares: shared },
    ],
    classes: [
      { id: "common", shares: common },
      { id: "option", shares: reserve },
    ],
    availablePool: { holderId: "reserve", classId: "option", shares: reserve },
    grantedShares: "0",
    outstanding: [
      { classId: "common", shares: common, reportingShares: common },
    ],
  };
}

function request(
  baseline: Hypothetical,
  financing: SimulationInputs["financing"],
): SimulationEnvelope {
  return {
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs: { baseline, currency: "USD", financing },
  };
}

function run(input: SimulationEnvelope) {
  const result = simulateScenario(input);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

it.each(poolGoldens.targets)("places a $timing target", (golden) => {
  const input = request(opening("900", "50"), {
    kind: "priced",
    pool: {
      kind: "target",
      timing: golden.timing as "pre-money" | "post-money",
      targetAvailableFraction: "0.2",
    },
    round: {
      classId: "preferred",
      valuation: {
        basis: golden.basis as "pre-money" | "post-money",
        amount: golden.valuation,
      },
      baseCash: "250000",
      checks: [],
      remainderHolderId: "buyer",
    },
  });
  const result = run(input);
  expect(result.assumptions.pricingShares).toBe(golden.pricingShares);
  expect(result.financing.round).toMatchObject({
    price: golden.price,
    classDelta: { shares: golden.issued },
    unspentCash: golden.unspentCash.replace(/\/1$/u, ""),
  });
  expect(result.pool.increaseShares).toBe(golden.increase);
  expect(result.ownership.after).toMatchObject({
    fullyDilutedShares: golden.total,
    availablePool: { shares: golden.available },
  });
  const kinds =
    golden.timing === "pre-money" ? ["pool", "cash"] : ["cash", "pool"];
  expect(result.stages.map(({ kind }) => kind)).toEqual(kinds);
  expect(result.stages[0].ownership.after).toEqual(
    result.stages[1].ownership.before,
  );
  expect(result.outstanding).toHaveLength(2);
});

it("requires the allocated shares to reconcile with a pool target", () => {
  const golden = poolGoldens.separateFloors;
  const input = request(opening(golden.opening, "0"), {
    kind: "priced",
    pool: {
      kind: "target",
      timing: "post-money",
      targetAvailableFraction: "0.2",
    },
    round: {
      classId: "preferred",
      valuation: { basis: "pre-money", amount: golden.valuation },
      baseCash: golden.baseCash,
      checks: golden.checks,
    },
  });
  const financing = input.inputs.financing;
  if (financing.kind !== "priced") throw new Error("Expected a priced round");
  expect(simulateScenario(input)).toMatchObject({
    ok: false,
    code: "invalid_scenario_terms",
  });
  financing.round.remainderHolderId = "remainder";
  expect(run(input).ownership.after.fullyDilutedShares).toBe(
    golden.filledTotal,
  );

  delete financing.round.remainderHolderId;
  financing.pool = {
    kind: "fixed",
    timing: "post-money",
    increaseShares: golden.increase,
  };
  const fixed = run(input);
  expect(fixed.financing.round).toMatchObject({
    price: golden.price,
    classDelta: { shares: golden.placed },
    base: { unallocatedShares: golden.unallocated },
    unspentCash: golden.fixedUnspentCash,
  });
  expect(fixed.ownership.after.fullyDilutedShares).toBe(golden.fixedTotal);
});

const preferred = {
  seniority: "1",
  preferenceMultiple: "1",
  election: "retain",
  participation: "none",
  conversionAllowed: true,
} as const;

function withExit(input: SimulationEnvelope, names: string[]) {
  input.inputs.exit = {
    proceeds: { currency: "USD", amount: "10" },
    payoutScale: 2,
    classes: [
      { classId: "common", kind: "common" },
      ...names.map((classId) => ({
        classId,
        kind: "preferred" as const,
        preferred,
      })),
    ],
  };
}

it.each(noteGoldens)("$name", (golden) => {
  const { round, notes, expected } = golden;
  const basis = round.basis as "pre-money" | "post-money";
  type Notes = Extract<
    SimulationInputs["financing"],
    { kind: "notes" }
  >["notes"];
  const baseline = opening(
    golden.opening.founder,
    golden.opening.pool,
    golden.opening.shared,
  );
  const input = request(baseline, {
    kind: "notes",
    pricingBasis: "independent-of-notes",
    conversionDate: "2024-12-31",
    pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
    round: {
      classId: "preferred",
      valuation: { basis, amount: round.valuation },
      baseCash: round.baseCash,
      remainderHolderId: "buyer",
      checks: [],
    },
    notes: notes.map(
      ({ noteId, holderId, classId, cap, principal, ...terms }) => ({
        noteId,
        holderId,
        classId,
        terms: {
          ...terms,
          principal: { amount: principal, currency: "USD" },
          accrualStart: "2024-01-01",
          dayCount: { convention: "ACTUAL_365" },
          accrual: { method: "SIMPLE" },
          cap: cap && { ...cap, basis: "fixed" },
        },
      }),
    ) as Notes,
  });

  const result = run(input);
  expect(result.financing.round.price).toBe(round.price.replace(/\/1$/u, ""));
  expect(result.financing.round.classDelta.shares).toBe(round.cashShares);
  if (result.financing.kind !== "notes" || !result.financing.conversion) {
    throw new Error("Expected note trace");
  }
  const conversion = result.financing.conversion;
  expect(conversion.convertedShares).toBe(expected.convertedShares);
  expect(conversion.closingFullyDilutedShares).toBe(expected.closingShares);
  for (const [index, row] of expected.conversions.entries()) {
    const exact = (value: string) => value.replace(/\/1$/u, "");
    expect(conversion.conversions[index]).toMatchObject({
      noteId: row.noteId,
      shares: row.shares,
      priceSources: row.priceSources,
      accruedInterest: { amount: exact(row.accruedInterest) },
      unconvertedInterest: { amount: exact(row.unconvertedInterest) },
      conversionBasis: { amount: exact(row.conversionBasis) },
      conversionPrice: { amount: exact(row.conversionPrice) },
      exactShares: exact(row.exactShares),
      shareResidual: { amount: exact(row.shareResidual) },
      moneyResidual: { amount: exact(row.moneyResidual) },
    });
  }
  const { before, after, holders } = conversion.ownership;
  for (const axis of ["holders", "classes"] as const) {
    expect(after[axis]).toEqual(
      Object.entries(expected[axis]).map(([id, shares]) => ({ id, shares })),
    );
  }
  expect(after.availablePool).toEqual(before.availablePool);
  const ratio = (value: string) => (value.includes("/") ? value : value + "/1");
  expect(holders.find(({ id }) => id === "founder")?.after.percentage).toBe(
    expected.founderPercent.replace(/\/1$/u, ""),
  );
  expect(
    conversion.classPrices.map(({ classId, status, issuePrice, sources }) => ({
      classId,
      status,
      amount: issuePrice && ratio(issuePrice.amount),
      sources: sources.map(
        (source) =>
          `${source.kind === "cash" ? "cash" : source.noteId} ${ratio(source.amount)}`,
      ),
    })),
  ).toEqual(expected.classPrices);

  expect(result.stages.map(({ kind }) => kind)).toEqual(["conversion", "cash"]);
  const [conversionStage, cashStage] = result.stages;
  expect(conversionStage.ownership).toEqual(conversion.ownership);
  expect(before).toEqual(result.ownership.before);
  expect(cashStage.ownership.before).toEqual(after);
  expect(cashStage.ownership.after).toEqual(result.ownership.after);
  const cashClose = result.ownership.after;
  expect(cashClose.fullyDilutedShares).toBe(expected.afterCashShares);
  expect(
    Object.fromEntries(cashClose.holders.map(({ id, shares }) => [id, shares])),
  ).toEqual({ ...expected.holders, buyer: round.cashShares });
  expect(
    Object.fromEntries(cashClose.classes.map(({ id, shares }) => [id, shares])),
  ).toEqual({
    ...expected.classes,
    preferred: (
      BigInt(expected.classes.preferred) + BigInt(round.cashShares)
    ).toString(),
  });

  withExit(input, ["note-preferred", "preferred"]);
  if (basis === "pre-money") {
    expect(simulateScenario(input)).toMatchObject({
      ok: false,
      code: "invalid_scenario_terms",
    });
  } else {
    expect(run(input).waterfall?.allocations).toMatchObject([
      { classId: "common", payoutDisplay: "4.50" },
      { classId: "note-preferred", payoutDisplay: "1.50" },
      { classId: "preferred", payoutDisplay: "4.00" },
    ]);
  }
});

it("compares scenarios with extra pro rata and a post-money pool", () => {
  const input = request(opening("25", "0", "75"), {
    kind: "priced",
    pool: { kind: "fixed", timing: "post-money", increaseShares: "6" },
    round: {
      classId: "preferred",
      valuation: { basis: "pre-money", amount: "1000" },
      baseCash: "100",
      checks: [],
      remainderHolderId: "buyer",
      participation: { mode: "extra", holderIds: ["founder"] },
    },
  });
  const before = run(input);
  expect(before.financing.round.extra).toMatchObject({
    shares: "3",
    unspentCash: "10/3",
  });
  expect(before.ownership.after.fullyDilutedShares).toBe("119");
  const financing = input.inputs.financing;
  if (financing.kind !== "priced") throw new Error("Expected a priced round");
  delete financing.round.participation;
  const difference = compareSimulatedOwnership(before, run(input));
  expect(difference.holders.find(({ id }) => id === "founder")).toMatchObject({
    shareChange: "-3",
    display: { percentagePointChange: "-1.9777 pp" },
  });
  expect(before.ownership.after.fullyDilutedShares).toBe("119");
});

it("denies invalid JSON contracts and mixed currencies", () => {
  const input = request(opening("100", "0"), {
    kind: "priced",
    pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
    round: {
      classId: "preferred",
      valuation: { basis: "pre-money", amount: "1000" },
      baseCash: "100",
      checks: [],
      remainderHolderId: "buyer",
    },
  });
  expect(parseSimulationEnvelope(input)).toEqual({ ok: true, value: input });
  const oldVersion = { ...input, engine_version: "previous" };
  expect(simulateScenario(oldVersion)).toMatchObject({
    ok: false,
    code: "invalid_scenario_input",
  });
  const financing = input.inputs.financing;
  const malformed = [
    { ...financing, round: { ...financing.round, baseCash: 100 } },
    { ...financing, round: { ...financing.round, baseCash: "1e2" } },
    { ...financing, instruments: [] },
    {
      ...financing,
      pool: { ...financing.pool, targetAvailableFraction: "0.1" },
    },
  ];
  for (const candidate of malformed) {
    const invalid = {
      ...input,
      inputs: { ...input.inputs, financing: candidate },
    };
    expect(simulateScenario(invalid)).toMatchObject({
      ok: false,
      code: "invalid_scenario_input",
    });
  }
  let invoked = false;
  const accessor = Object.defineProperty({ ...input }, "inputs", {
    get() {
      invoked = true;
      return input.inputs;
    },
  });
  expect(simulateScenario(accessor).ok).toBe(false);
  expect(invoked).toBe(false);

  withExit(input, ["preferred"]);
  if (!input.inputs.exit) throw new Error("Expected confirmed exit terms");
  input.inputs.exit.proceeds.currency = "CAD";
  expect(simulateScenario(input)).toMatchObject({
    ok: false,
    code: "invalid_scenario_terms",
  });
});

it("applies MFN elections and rejects infeasible conversions", () => {
  const input = request(opening("100", "0"), {
    kind: "safes",
    includeSafeConversions: false,
    pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
    round: {
      classId: "preferred",
      valuation: { basis: "post-money", amount: "1100" },
      baseCash: "100",
      checks: [],
      remainderHolderId: "buyer",
    },
    rounding: "floor",
    tieBreak: "cap",
    instruments: [
      {
        currency: "USD",
        holderId: "safe-holder",
        capClassId: "safe-preferred",
        safe: {
          id: "safe",
          purchaseAmount: "20",
          terms: {
            cap: {
              valuation: "2000",
              basis: "pre-money",
              poolIncreaseIncludedShares: "0",
            },
            discountRate: null,
          },
          mfn: {
            decision: "adopt",
            terms: {
              cap: {
                valuation: "500",
                basis: "pre-money",
                poolIncreaseIncludedShares: "0",
              },
              discountRate: "0.25",
            },
          },
        },
      },
    ],
  });
  const financing = input.inputs.financing;
  if (financing.kind !== "safes") throw new Error("Expected a SAFE scenario");
  // At $10/share, cash buys 10. The elected $500 cap prices 4 shares at $5.
  expect(run(input)).toMatchObject({
    financing: {
      round: { price: "10" },
      conversion: {
        conversions: [
          {
            mfnElection: "adopt",
            reason: "cap",
            price: "5",
            wholeShares: "4",
          },
        ],
      },
    },
    ownership: { after: { fullyDilutedShares: "114" } },
  });
  const [{ safe }] = financing.instruments;
  safe.mfn = { decision: "decline" };
  expect(run(input).ownership.after.fullyDilutedShares).toBe("112");
  safe.terms.cap = {
    valuation: "20",
    basis: "post-money",
    poolIncreaseIncludedShares: "0",
  };
  expect(simulateScenario(input)).toMatchObject({
    ok: false,
    code: "invalid_scenario_terms",
  });
});

it("denies issuance into an opening class on a different share basis", () => {
  const baseline = opening("100", "0");
  baseline.fullyDilutedShares = "120";
  baseline.holders.push({ id: "prior-investor", shares: "20" });
  baseline.classes.push({ id: "legacy-preferred", shares: "20" });
  baseline.outstanding.push({
    classId: "legacy-preferred",
    shares: "10",
    reportingShares: "20",
  });
  const input = request(baseline, {
    kind: "priced",
    pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
    round: {
      classId: "legacy-preferred",
      valuation: { basis: "pre-money", amount: "1200" },
      baseCash: "100",
      checks: [],
      remainderHolderId: "buyer",
    },
  });
  expect(simulateScenario(input)).toMatchObject({
    ok: false,
    message: "Simulated issuances require a new class or the reporting class",
  });
});

it("applies an exact issue price to a participation cap", () => {
  const input = request(opening("3", "0"), {
    kind: "priced",
    pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
    round: {
      classId: "preferred",
      valuation: { basis: "pre-money", amount: "1" },
      baseCash: "1",
      checks: [],
      remainderHolderId: "buyer",
    },
  });
  input.inputs.exit = {
    proceeds: { currency: "USD", amount: "4" },
    payoutScale: 2,
    classes: [
      { classId: "common", kind: "common" },
      {
        classId: "preferred",
        kind: "preferred",
        preferred: {
          ...preferred,
          participation: "participating",
          participationCapMultiple: "2",
        },
      },
    ],
  };
  // Three cash shares at $1/3 claim $1. The $2 cap leaves $2 for common.
  const result = run(input);
  expect(result.financing.priceDisplay).toBe("0.33333333");
  expect(result.waterfall?.allocations).toMatchObject([
    { classId: "common", payoutDisplay: "2.00" },
    { classId: "preferred", preferenceClaim: "1", payoutDisplay: "2.00" },
  ]);
  expect(result.waterfall?.unspentProceeds).toBe("0");
});
