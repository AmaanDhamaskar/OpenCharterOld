import { describe, expect, it } from "vitest";
import golden from "../test/golden/pool-top-up.json";
import { ExactValue } from "./exact-value.ts";
import { calculatePoolTopUp } from "./pool-top-up.ts";
import type { PoolTopUpInput } from "./pool-top-up.ts";

const baseline: PoolTopUpInput = {
  timing: "pre-money",
  existingHolderShares: 1n,
  reservedShares: 0n,
  grantedShares: 0n,
  preMoneyValuation: "2",
  investmentBudget: "1",
  targetAvailableFraction: "0.6",
  issuanceRounding: "floor",
};

const ratio = (value: ExactValue) => `${value.numerator}/${value.denominator}`;

describe("pool top-up golden cases", () => {
  it.each(golden)("$name", ({ input, expected, expectedError }) => {
    const terms: PoolTopUpInput = {
      ...input,
      timing: input.timing as PoolTopUpInput["timing"],
      issuanceRounding:
        input.issuanceRounding as PoolTopUpInput["issuanceRounding"],
      existingHolderShares: BigInt(input.existingHolderShares),
      reservedShares: BigInt(input.reservedShares),
      grantedShares: BigInt(input.grantedShares),
    };
    if (expectedError) {
      expect(() => calculatePoolTopUp(terms)).toThrow(expectedError);
      return;
    }

    const result = calculatePoolTopUp(terms);
    const { after, before, pricePerShare, pricingShares, topUpShares } = result;
    expect({
      topUpShares: String(topUpShares),
      pricingShares: String(pricingShares),
      pricePerShare: ratio(pricePerShare),
      issuance: String(after.newInvestorShares),
      investmentUsed: ratio(result.investmentUsed),
      unspentInvestment: ratio(result.unspentInvestment),
      available: String(after.availableShares),
      fullyDiluted: String(after.fullyDilutedShares),
      fraction: ratio(after.ownership.available),
    }).toEqual(expected);

    const budget = ExactValue.fromDecimal(terms.investmentBudget);
    const valuation = ExactValue.fromDecimal(terms.preMoneyValuation);
    const target = ExactValue.fromDecimal(terms.targetAvailableFraction);
    expect(
      pricePerShare
        .multiply(ExactValue.fromInteger(pricingShares))
        .compare(valuation),
    ).toBe(0);
    expect(
      result.exactInvestorEntitlement.multiply(pricePerShare).compare(budget),
    ).toBe(0);
    expect(
      result.investmentUsed.add(result.unspentInvestment).compare(budget),
    ).toBe(0);
    expect(result.unspentInvestment.numerator).toBeGreaterThanOrEqual(0n);
    expect(result.unspentInvestment.compare(pricePerShare)).toBe(-1);
    expect(after.ownership.available.compare(target)).toBeGreaterThanOrEqual(0);
    expect(before.reservedShares).toBe(terms.reservedShares);
    expect(after.reservedShares).toBe(before.reservedShares + topUpShares);
    expect(after.existingHolderShares).toBe(terms.existingHolderShares);
    expect(after.grantedShares).toBe(terms.grantedShares);
    expect(after.fullyDilutedShares).toBe(
      before.fullyDilutedShares + topUpShares + after.newInvestorShares,
    );

    for (const snapshot of [before, after]) {
      expect(snapshot.reservedShares).toBe(
        snapshot.grantedShares + snapshot.availableShares,
      );
      expect(snapshot.fullyDilutedShares).toBe(
        snapshot.existingHolderShares +
          snapshot.reservedShares +
          snapshot.newInvestorShares,
      );
      const ownership = snapshot.ownership;
      const fraction = (shares: bigint) =>
        ratio(ExactValue.fromRatio(shares, snapshot.fullyDilutedShares));
      expect({
        existingHolders: ratio(ownership.existingHolders),
        granted: ratio(ownership.granted),
        newInvestor: ratio(ownership.newInvestor),
        available: ratio(ownership.available),
      }).toEqual({
        existingHolders: fraction(snapshot.existingHolderShares),
        granted: fraction(snapshot.grantedShares),
        newInvestor: fraction(snapshot.newInvestorShares),
        available: fraction(snapshot.availableShares),
      });
      expect(
        ratio(
          ownership.existingHolders
            .add(ownership.granted)
            .add(ownership.newInvestor)
            .add(ownership.available),
        ),
      ).toBe("1/1");
    }

    if (topUpShares > 0n) {
      const previousPricing =
        terms.timing === "pre-money" ? pricingShares - 1n : pricingShares;
      const previousIssue = budget
        .multiply(ExactValue.fromInteger(previousPricing))
        .divide(valuation)
        .round(0, "floor");
      const previousTotal =
        before.fullyDilutedShares + topUpShares - 1n + previousIssue;
      expect(
        ExactValue.fromRatio(after.availableShares - 1n, previousTotal).compare(
          target,
        ),
      ).toBe(-1);
    }
  });
});

describe("pool top-up input snapshot", () => {
  it.each([
    ["pre-money", "post-money", 7n, 3n, 6n],
    ["post-money", "pre-money", 1n, 0n, 2n],
  ] as const)(
    "uses the first %s timing and floor rounding throughout",
    (
      initialTiming,
      laterTiming,
      pricingShares,
      investorShares,
      topUpShares,
    ) => {
      let timingReads = 0;
      let roundingReads = 0;
      const terms = Object.defineProperties(
        { ...baseline },
        {
          timing: {
            get: () => (timingReads++ === 0 ? initialTiming : laterTiming),
          },
          issuanceRounding: {
            get: () => (roundingReads++ === 0 ? "floor" : "ceil"),
          },
        },
      );

      const result = calculatePoolTopUp(terms);

      expect(timingReads).toBe(1);
      expect(roundingReads).toBe(1);
      expect(result.pricingShares).toBe(pricingShares);
      expect(result.after.newInvestorShares).toBe(investorShares);
      expect(result.topUpShares).toBe(topUpShares);
      expect(result.investmentUsed.compare(ExactValue.fromInteger(1n))).toBe(
        -1,
      );
      expect(
        result.after.ownership.available.compare(ExactValue.fromDecimal("0.6")),
      ).toBeGreaterThanOrEqual(0);
    },
  );
});

describe("first feasible top-up", () => {
  it.each(["pre-money", "post-money"] as const)(
    "agrees with exhaustive whole-share enumeration for small %s cases",
    (timing) => {
      for (let held = 1n; held <= 3n; held++) {
        for (let available = 0n; available <= 2n; available++) {
          for (let valuation = 1n; valuation <= 4n; valuation++) {
            for (let budget = 0n; budget <= 4n; budget++) {
              for (let tenths = 0n; tenths <= 9n; tenths++) {
                const terms = {
                  ...baseline,
                  timing,
                  existingHolderShares: held,
                  reservedShares: available,
                  preMoneyValuation: String(valuation),
                  investmentBudget: String(budget),
                  targetAvailableFraction: `0.${tenths}`,
                };
                let extra = 0n;
                // Positive pre-money slope is at least 1/40 here. The largest
                // post-money base is 25, so 250 candidates cover both timings.
                for (; extra <= 250n; extra++) {
                  const base = held + available;
                  const pricing = timing === "pre-money" ? base + extra : base;
                  const issue = (budget * pricing) / valuation;
                  if (
                    10n * (available + extra) >=
                    tenths * (base + extra + issue)
                  )
                    break;
                }
                if (extra > 250n) {
                  expect(() => calculatePoolTopUp(terms)).toThrow(
                    "Pre-money pool target is infeasible",
                  );
                } else {
                  expect(calculatePoolTopUp(terms).topUpShares).toBe(extra);
                }
              }
            }
          }
        }
      }
    },
  );

  it("finds the first feasible share across a band wider than the safe integer range", () => {
    const scale = 10n ** 64n;
    const result = calculatePoolTopUp({
      ...baseline,
      targetAvailableFraction: `0.${"6".repeat(64)}`,
    });
    // The gap is 1/scale. An odd pricing base saves a half share of issuance,
    // so it first qualifies at the odd integer scale * (1 - target / 2).
    expect(result.topUpShares).toBe((2n * scale + 1n) / 3n - 1n);
  });

  it("retains the entire budget when it buys less than one whole share", () => {
    const result = calculatePoolTopUp({
      ...baseline,
      targetAvailableFraction: "0",
    });
    expect(result.after.newInvestorShares).toBe(0n);
    expect(ratio(result.unspentInvestment)).toBe("1/1");
  });
});

describe("pool top-up denials", () => {
  it.each([
    ["negative shares", { existingHolderShares: -1n }],
    ["non-bigint shares", { reservedShares: 2 }],
    ["granted exceeds reserved", { grantedShares: 1n }],
    ["empty holders", { existingHolderShares: 0n, reservedShares: 100n }],
    ["negative budget", { investmentBudget: "-1" }],
    ["zero valuation", { preMoneyValuation: "0" }],
    ["ambiguous valuation", { postMoneyValuation: "3" }],
    ["missing timing choice", { timing: undefined }],
    ["missing rounding choice", { issuanceRounding: undefined }],
    ["different rounding choice", { issuanceRounding: "ceil" }],
    ["negative target", { targetAvailableFraction: "-0.01" }],
    ["100 percent target", { targetAvailableFraction: "1" }],
    ["target supplied in percent units", { targetAvailableFraction: "60" }],
    ["invalid monetary text", { investmentBudget: "1e10" }],
    ["oversized monetary text", { investmentBudget: "1".repeat(129) }],
    ["oversized share input", { existingHolderShares: 10n ** 128n }],
    [
      "oversized initial total",
      { existingHolderShares: 10n ** 128n - 1n, reservedShares: 1n },
    ],
    ["oversized pre-money top-up", { existingHolderShares: 3n * 10n ** 127n }],
    [
      "oversized final total",
      {
        timing: "post-money",
        existingHolderShares: 10n ** 128n - 1n,
        investmentBudget: "2",
        targetAvailableFraction: "0",
      },
    ],
  ])("rejects %s", (_name, override) => {
    expect(() =>
      calculatePoolTopUp({ ...baseline, ...override } as PoolTopUpInput),
    ).toThrow();
  });
});
