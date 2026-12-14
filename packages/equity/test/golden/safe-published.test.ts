import { describe, expect, it } from "vitest";

import seriesA from "./safe-published-series-a.json";
import seriesSeed from "./safe-published-series-seed.json";

const fixtures = [seriesA, seriesSeed];

function ratio(value: string): [bigint, bigint] {
  expect(value).toMatch(/^(0|[1-9][0-9]*)\/[1-9][0-9]*$/);
  const [numerator, denominator] = value.split("/");
  return [BigInt(numerator), BigInt(denominator)];
}

function sum(counts: Record<string, bigint>): bigint {
  return Object.values(counts).reduce((total, count) => total + count, 0n);
}

function checkOwnership(
  ownership: Record<string, string>,
  counts: Record<string, bigint>,
) {
  const total = sum(counts);
  expect(ownership).toEqual(
    Object.fromEntries(
      Object.entries(counts).map(([key, count]) => [key, `${count}/${total}`]),
    ),
  );
}

function checkEntitlement(
  numerator: bigint,
  denominator: bigint,
  wholeShares: bigint,
  residue: string,
) {
  const [residualNumerator, residualDenominator] = ratio(residue);
  expect(residualNumerator).toBeLessThan(residualDenominator);
  expect(
    (wholeShares * residualDenominator + residualNumerator) * denominator,
  ).toBe(numerator * residualDenominator);
}

it("designates a single simulator exit case", () => {
  expect(
    fixtures
      .filter((fixture) => fixture.simulatorExitCase)
      .map((fixture) => fixture.id),
  ).toEqual(["series-a"]);
});

describe.each(fixtures)("$id", ({ inputs, expected }) => {
  const { capitalization, safes, financing } = inputs;
  const safeA = BigInt(expected.safes["safe-a"].wholeShares);
  const safeB = BigInt(expected.safes["safe-b"].wholeShares);
  const proRataParticipant = financing.proRataParticipant as keyof typeof safes;
  const poolIncrease = BigInt(financing.poolIncreaseShares);
  const before = {
    founders: BigInt(capitalization.commonShares),
    "safe-a": 0n,
    "safe-b": 0n,
    lead: 0n,
    "other-new": 0n,
    "granted-options": BigInt(capitalization.grantedOptions),
    "promised-options": BigInt(capitalization.promisedOptions),
    "available-options": BigInt(capitalization.availableOptions),
  };
  const beforeShares = sum(before);
  const afterConversion = { ...before, "safe-a": safeA, "safe-b": safeB };
  const conversionShares = beforeShares + safeA + safeB;

  it("reconciles prices, conversion entitlements and share fractions", () => {
    const [roundNumerator, roundDenominator] = ratio(
      expected.financing.roundPriceUsd,
    );
    const preMoney = BigInt(financing.preMoneyValuationUsd);
    expect(roundNumerator * (conversionShares + poolIncrease)).toBe(
      preMoney * roundDenominator,
    );

    const [fractionalCap, denominator] = ratio(
      expected.fractionalConversionCapitalizationShares,
    );
    let fractionalConversions = 0n;
    let commonDenominator = 1n;
    for (const key of ["safe-a", "safe-b"] as const) {
      const terms = safes[key];
      const result = expected.safes[key];
      const cap = BigInt(terms.postMoneyCapUsd);
      const purchase = BigInt(terms.purchaseUsd);
      expect(["cap", "round"]).toContain(result.conversionBasis);
      const [capNumerator, capDenominator] = ratio(result.capPriceUsd);
      expect(capNumerator * conversionShares).toBe(cap * capDenominator);
      const useCap = result.conversionBasis === "cap";
      const [chosenNumerator, chosenDenominator] = useCap
        ? [capNumerator, capDenominator]
        : [roundNumerator, roundDenominator];
      const [otherNumerator, otherDenominator] = useCap
        ? [roundNumerator, roundDenominator]
        : [capNumerator, capDenominator];
      expect(chosenNumerator * otherDenominator).toBeLessThan(
        otherNumerator * chosenDenominator,
      );
      expect(result.stockClass).toBe(
        useCap ? `${key}-preferred` : "round-preferred",
      );
      checkEntitlement(
        purchase * chosenDenominator,
        chosenNumerator,
        BigInt(result.wholeShares),
        result.unissuedFractionalShares,
      );

      const fractionalBasis = useCap
        ? fractionalCap
        : fractionalCap + poolIncrease * denominator;
      const priceBasis = useCap ? cap : preMoney;
      const fractionalEntitlement = purchase * fractionalBasis;
      expect(BigInt(result.wholeShares)).toBe(
        fractionalEntitlement / (priceBasis * denominator),
      );
      fractionalConversions =
        fractionalConversions * priceBasis +
        fractionalEntitlement * commonDenominator;
      commonDenominator *= priceBasis;
    }
    expect(
      (fractionalCap - beforeShares * denominator) * commonDenominator,
    ).toBe(fractionalConversions);
  });

  it("reconciles financing shares and cash", () => {
    const result = expected.financing;
    const total = BigInt(result.wholeNewShares);
    const lead = BigInt(result.leadShares);
    const proRata = BigInt(result.proRataShares);
    const other = BigInt(result.otherNewShares);
    const cash = BigInt(financing.newCashTargetUsd);
    const [priceNumerator, priceDenominator] = ratio(result.roundPriceUsd);

    checkEntitlement(
      cash * priceDenominator,
      priceNumerator,
      total,
      result.unissuedFractionalShares,
    );
    expect(lead).toBe(
      (BigInt(financing.leadCashTargetUsd) * priceDenominator) / priceNumerator,
    );
    expect(proRataParticipant).toBe("safe-b");
    expect(proRata).toBe(
      (total * afterConversion[proRataParticipant]) / conversionShares,
    );
    expect(lead + proRata + other).toBe(total);
    expect(other).toBeGreaterThanOrEqual(0n);

    const [residual, denominator] = ratio(result.unacceptedCashUsd);
    expect(
      (cash * priceDenominator - total * priceNumerator) * denominator,
    ).toBe(residual * priceDenominator);
  });

  it("reconciles before, converted and closed ownership by participant and class", () => {
    const ownership = expected.ownership;
    const afterFinancing = {
      ...afterConversion,
      [proRataParticipant]:
        afterConversion[proRataParticipant] +
        BigInt(expected.financing.proRataShares),
      lead: BigInt(expected.financing.leadShares),
      "other-new": BigInt(expected.financing.otherNewShares),
      "available-options": before["available-options"] + poolIncrease,
    };
    const classes = {
      common: before.founders,
      "safe-a-preferred": 0n,
      "safe-b-preferred": 0n,
      "round-preferred": 0n,
      "option-plan": beforeShares - before.founders,
    };
    const convertedClasses = { ...classes };
    const safeAClass = expected.safes["safe-a"]
      .stockClass as keyof typeof classes;
    const safeBClass = expected.safes["safe-b"]
      .stockClass as keyof typeof classes;
    convertedClasses[safeAClass] += safeA;
    convertedClasses[safeBClass] += safeB;

    checkOwnership(ownership.before.byParticipant, before);
    checkOwnership(ownership.before.byClass, classes);
    checkOwnership(ownership.afterConversion.byParticipant, afterConversion);
    checkOwnership(ownership.afterConversion.byClass, convertedClasses);
    checkOwnership(ownership.afterFinancing.byParticipant, afterFinancing);
    checkOwnership(ownership.afterFinancing.byClass, {
      ...convertedClasses,
      "round-preferred":
        convertedClasses["round-preferred"] +
        BigInt(expected.financing.wholeNewShares),
      "option-plan": classes["option-plan"] + poolIncrease,
    });
  });
});
