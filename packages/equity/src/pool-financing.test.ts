import { describe, expect, it } from "vitest";
import golden from "../test/golden/pool-financing.json";
import type { ExactValue } from "./exact-value.ts";
import { financeWithPool, type PoolFinancingInput } from "./pool-financing.ts";

type Timing = PoolFinancingInput["pool"]["timing"];

const opening = Object.freeze({
  fullyDilutedShares: 950n,
  holders: Object.freeze([
    Object.freeze({ id: "founder", shares: 650n }),
    Object.freeze({ id: "employee", shares: 50n }),
    Object.freeze({ id: "advisor", shares: 200n }),
  ]),
  classes: Object.freeze([
    Object.freeze({ id: "plan", shares: 100n }),
    Object.freeze({ id: "common", shares: 850n }),
  ]),
  availablePool: Object.freeze({
    holderId: "reserve",
    classId: "plan",
    shares: 50n,
  }),
});
const baseline = {
  opening,
  currency: "USD",
  grantedShares: 50n,
  pool: { kind: "target", timing: "pre-money", targetAvailableFraction: "0.2" },
  round: {
    classId: "preferred",
    baseCash: "250000",
    valuation: { basis: "pre-money", amount: "1000000" },
    checks: [],
    remainderHolderId: "lead",
  },
} satisfies PoolFinancingInput;

function ratio(value: ExactValue) {
  return `${value.numerator}/${value.denominator}`;
}

describe("pool financing", () => {
  it.each(golden.targets)("reconciles the $timing golden", (example) => {
    const timing = example.timing as Timing;
    const basis = example.basis as Timing;
    const terms: PoolFinancingInput = {
      ...baseline,
      pool: { ...baseline.pool, timing },
      round: {
        ...baseline.round,
        valuation: { basis, amount: example.valuation },
      },
    };
    const { assumptions, financing, ownership, pool } = financeWithPool(terms);
    expect(assumptions.pricingShares).toBe(BigInt(example.pricingShares));
    expect(ratio(financing.price)).toBe(example.price);
    expect(financing.classDelta.shares).toBe(BigInt(example.issued));
    expect(financing.base.unallocatedShares).toBe(0n);
    expect(ratio(financing.unspentCash)).toBe(example.unspentCash);
    expect(pool.increaseShares).toBe(BigInt(example.increase));
    expect(pool.grantedShares).toBe(50n);
    expect(pool.reservedShares).toBe(BigInt(example.available) + 50n);
    expect(ownership.after.availablePool.shares).toBe(
      BigInt(example.available),
    );
    expect(ownership.after.fullyDilutedShares).toBe(BigInt(example.total));
    expect(pool.availableFraction.numerator * 5n).toBeGreaterThanOrEqual(
      pool.availableFraction.denominator,
    );
    const previous = financeWithPool({
      ...terms,
      pool: { kind: "fixed", timing, increaseShares: pool.increaseShares - 1n },
    });
    const beforeBoundary = previous.ownership.after;
    expect(beforeBoundary.availablePool.shares).toBe(
      BigInt(example.previousAvailable),
    );
    expect(beforeBoundary.fullyDilutedShares).toBe(
      BigInt(example.previousTotal),
    );
    expect(beforeBoundary.availablePool.shares * 5n).toBeLessThan(
      beforeBoundary.fullyDilutedShares,
    );
  });

  it("requires actual target issuance after separate buyer floors", () => {
    const sample = golden.separateFloors;
    const shares = BigInt(sample.opening);
    const terms: PoolFinancingInput = {
      ...baseline,
      opening: {
        fullyDilutedShares: shares,
        holders: [{ id: "founder", shares }],
        classes: [{ id: "common", shares }],
        availablePool: { ...opening.availablePool, shares: 0n },
      },
      grantedShares: 0n,
      pool: { ...baseline.pool, timing: "post-money" },
      round: {
        classId: baseline.round.classId,
        baseCash: sample.baseCash,
        valuation: { basis: "pre-money", amount: sample.valuation },
        checks: sample.checks,
      },
    };
    expect(() => financeWithPool(terms)).toThrow(/shares differ/u);
    const fixed = financeWithPool({
      ...terms,
      pool: {
        kind: "fixed",
        timing: "post-money",
        increaseShares: BigInt(sample.increase),
      },
    });
    expect(ratio(fixed.financing.price)).toBe(sample.price);
    expect(fixed.financing.base.shareTarget).toBe(BigInt(sample.assumedIssued));
    expect(fixed.financing.base.shares).toBe(BigInt(sample.placed));
    expect(fixed.financing.base.unallocatedShares).toBe(
      BigInt(sample.unallocated),
    );
    expect(ratio(fixed.financing.unspentCash)).toBe(sample.fixedUnspentCash);
    expect(fixed.ownership.after.fullyDilutedShares).toBe(
      BigInt(sample.fixedTotal),
    );

    const filled = financeWithPool({
      ...terms,
      round: { ...terms.round, remainderHolderId: "remainder" },
    });
    expect(filled.pool.increaseShares).toBe(BigInt(sample.increase));
    expect(filled.financing.classDelta.shares).toBe(
      BigInt(sample.assumedIssued),
    );
    expect(ratio(filled.financing.unspentCash)).toBe(sample.filledUnspentCash);
    expect(filled.ownership.after.fullyDilutedShares).toBe(
      BigInt(sample.filledTotal),
    );
  });

  it("derives included participation from opening balances", () => {
    const checks = Object.freeze([
      Object.freeze({ holderId: "buyer-b", cash: "25000" }),
      Object.freeze({ holderId: "buyer-a", cash: "100000" }),
    ]);
    const holderIds = Object.freeze(["employee", "advisor"]);
    const round = Object.freeze({
      ...baseline.round,
      checks,
      participation: Object.freeze({ mode: "included" as const, holderIds }),
    });
    const first = financeWithPool(Object.freeze({ ...baseline, round }));
    expect(first.assumptions.participationBasisShares).toBe(950n);
    expect(
      first.financing.holderDeltas.map(({ holderId, shares }) => [
        holderId,
        shares,
      ]),
    ).toEqual([
      ["advisor", 63n],
      ["buyer-a", 120n],
      ["buyer-b", 30n],
      ["employee", 15n],
      ["lead", 72n],
    ]);
    const permuted = financeWithPool({
      ...baseline,
      opening: {
        ...opening,
        holders: [...opening.holders].reverse(),
        classes: [...opening.classes].reverse(),
      },
      round: {
        ...round,
        checks: [...checks].reverse(),
        participation: {
          mode: "included",
          holderIds: [...holderIds].reverse(),
        },
      },
    });
    expect(permuted).toEqual(first);
    expect(opening.fullyDilutedShares).toBe(950n);
    expect(opening.availablePool.shares).toBe(50n);
    expect(first.ownership.after.fullyDilutedShares).toBe(1500n);
    expect(ratio(first.financing.cashPaid)).toBe("250000/1");
    expect(ratio(first.financing.unspentCash)).toBe("0/1");
  });

  it("adds extra participation and combines class deltas", () => {
    const result = financeWithPool({
      ...baseline,
      pool: { kind: "fixed", timing: "pre-money", increaseShares: 50n },
      round: {
        classId: "plan",
        valuation: { basis: "pre-money", amount: "1000" },
        baseCash: "250",
        checks: [{ holderId: "lead", cash: "100" }],
        participation: { mode: "extra", holderIds: ["employee"] },
      },
    });
    const { financing, ownership } = result;
    expect(financing.base.unallocatedShares).toBe(150n);
    expect(financing.extra.shares).toBe(5n);
    expect(ratio(financing.cashPaid)).toBe("105/1");
    expect(ratio(financing.unspentCash)).toBe("1355/9");
    expect(ownership.after.fullyDilutedShares).toBe(1105n);
    expect(ownership.after.availablePool.shares).toBe(100n);
    expect(ownership.after.classes).toContainEqual({
      id: "plan",
      shares: 255n,
    });
  });

  it("preserves the first feasible result across issuance jumps", () => {
    const shares = 1n;
    const result = financeWithPool({
      ...baseline,
      grantedShares: 0n,
      opening: {
        fullyDilutedShares: shares,
        holders: [{ id: "founder", shares }],
        classes: [{ id: "common", shares }],
        availablePool: { ...opening.availablePool, shares: 0n },
      },
      pool: { ...baseline.pool, targetAvailableFraction: "0.6" },
      round: {
        ...baseline.round,
        baseCash: "1",
        valuation: { basis: "pre-money", amount: "2" },
      },
    });
    expect(result.pool.increaseShares).toBe(6n);
    expect(result.financing.classDelta.shares).toBe(3n);
    expect(ratio(result.pool.availableFraction)).toBe("3/5");
  });

  it("normalizes a fractional post-money quote exactly", () => {
    const result = financeWithPool({
      ...baseline,
      pool: { ...baseline.pool, timing: "post-money" },
      round: {
        ...baseline.round,
        baseCash: "250000.125",
        valuation: { basis: "post-money", amount: "1250000.125" },
      },
    });
    expect(ratio(result.financing.price)).toBe("20000/19");
    expect(ratio(result.financing.unspentCash)).toBe("80019/152");
  });

  it.each([
    [{ currency: "US" }, /currency/u],
    [{ opening: { ...opening, fullyDilutedShares: 951n } }, /axes/u],
    [{ grantedShares: 51n }, /pool class/u],
    [
      { pool: { ...baseline.pool, targetAvailableFraction: "0.9" } },
      /infeasible/u,
    ],
    [{ pool: { ...baseline.pool, increaseShares: 1n } }, /unsupported/u],
    [
      { pool: { kind: "fixed", timing: "post-money", increaseShares: -1n } },
      /whole/u,
    ],
    [
      {
        pool: {
          kind: "fixed",
          timing: "post-money",
          increaseShares: 10n ** 128n,
        },
      },
      /whole/u,
    ],
    [
      { round: { ...baseline.round, remainderHolderId: "reserve" } },
      /reserve/u,
    ],
    [
      {
        round: {
          ...baseline.round,
          participation: { mode: "extra", holderIds: ["advisor"] },
        },
      },
      /extra/u,
    ],
    [
      {
        round: {
          ...baseline.round,
          participation: { mode: "included", holderIds: ["missing"] },
        },
      },
      /opening holder/u,
    ],
    [
      {
        round: {
          ...baseline.round,
          participation: {
            mode: "included",
            holderIds: Array<string>(1_001).fill("advisor"),
          },
        },
      },
      /participant count/u,
    ],
  ])("rejects invalid or unsupported terms %#", (change, error) => {
    const terms = { ...baseline, ...change } as PoolFinancingInput;
    expect(() => financeWithPool(terms)).toThrow(error);
  });

  it("rejects accessors without reading financing terms", () => {
    const terms = {
      ...baseline,
      pool: {
        ...baseline.pool,
        get targetAvailableFraction(): string {
          throw new Error("Accessor ran");
        },
      },
    };
    expect(() => financeWithPool(terms)).toThrow(/unsupported/u);
  });
});
