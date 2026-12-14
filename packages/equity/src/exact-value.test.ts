import { describe, expect, it } from "vitest";
import {
  ExactValue,
  MAX_COMPONENT_DIGITS,
  MAX_DECIMAL_DIGITS,
  MAX_SCALE,
} from "@opencharter/equity";
import type { RoundingMode } from "@opencharter/equity";

const decimal = ExactValue.fromDecimal;
const integer = ExactValue.fromInteger;
const ratio = ExactValue.fromRatio;

describe("exact construction", () => {
  it("reduces values, retains their sign and normalizes the denominator and zero", () => {
    const parsed = decimal("-0002.500");
    expect([parsed.numerator, parsed.denominator]).toEqual([-5n, 2n]);
    expect(decimal("+0002.500").compare(ratio(-5n, -2n))).toBe(0);
    expect(ratio(6n, -4n).format(1, "exact")).toBe("-1.5");
    for (const zero of [decimal("-000.000"), ratio(0n, -5n)]) {
      expect([zero.numerator, zero.denominator]).toEqual([0n, 1n]);
    }
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it.each([
    "",
    "+",
    "-",
    ".5",
    "5.",
    "--1",
    "+-1",
    "1e3",
    "1e-3",
    "0x10",
    "Infinity",
    "NaN",
    "1/2",
    "1_000",
    "1,000",
    "1.2.3",
    " 1",
    "1 ",
    "1\n",
    "1\r\n",
    "1\u2028",
    "1\u0000",
    "１.２",
  ])("rejects malformed decimal text %j", (input) => {
    expect(() => decimal(input)).toThrow(SyntaxError);
  });

  it("rejects values of the wrong runtime type without coercion", () => {
    const invalid = {
      toString() {
        throw new Error("unexpected coercion");
      },
    } as unknown as string;
    expect(() => decimal(invalid)).toThrow(TypeError);
    expect(() => decimal(0.1 as unknown as string)).toThrow(TypeError);
    expect(() => integer(1 as unknown as bigint)).toThrow(TypeError);
    expect(() => ratio(1n, "2" as unknown as bigint)).toThrow(TypeError);
    expect(() =>
      decimal("1").add({ numerator: 1n, denominator: 1n } as ExactValue),
    ).toThrow(TypeError);
  });

  it("bounds decimal total digits and fractional scale, including zeros", () => {
    const whole = "9".repeat(MAX_DECIMAL_DIGITS - MAX_SCALE);
    const fraction = "1".repeat(MAX_SCALE);
    expect(decimal(`-${whole}.${fraction}`).format(MAX_SCALE, "exact")).toBe(
      `-${whole}.${fraction}`,
    );
    expect(
      decimal("9".repeat(MAX_DECIMAL_DIGITS)).format(0, "exact"),
    ).toHaveLength(MAX_DECIMAL_DIGITS);
    expect(() => decimal("0".repeat(MAX_DECIMAL_DIGITS + 1))).toThrow(
      RangeError,
    );
    expect(() => decimal(`0.${"0".repeat(MAX_SCALE + 1)}`)).toThrow(RangeError);
    expect(() => decimal("1".repeat(10_000))).toThrow(RangeError);
  });

  it("bounds both bigint components before reducing and after arithmetic", () => {
    const limit = 10n ** BigInt(MAX_COMPONENT_DIGITS);
    const largestInteger = integer(limit - 1n);
    const smallestFraction = ratio(1n, limit - 1n);
    expect(largestInteger.numerator.toString()).toHaveLength(
      MAX_COMPONENT_DIGITS,
    );
    expect(smallestFraction.denominator).toBe(limit - 1n);
    expect(() => integer(-limit)).toThrow(RangeError);
    expect(() => ratio(limit, limit)).toThrow(RangeError);
    expect(() => ratio(1n, -limit)).toThrow(RangeError);
    expect(() => largestInteger.add(integer(1n))).toThrow(RangeError);
    expect(() => largestInteger.multiply(largestInteger)).toThrow(RangeError);
    expect(() => smallestFraction.multiply(smallestFraction)).toThrow(
      RangeError,
    );
    expect(smallestFraction.subtract(smallestFraction).format(0, "exact")).toBe(
      "0",
    );
    expect(smallestFraction.divide(smallestFraction).format(0, "exact")).toBe(
      "1",
    );
    expect(
      ratio(limit - 1n, 2n)
        .multiply(ratio(2n, limit - 1n))
        .format(0, "exact"),
    ).toBe("1");
  });
});

describe("exact operations", () => {
  it("compares exact values and retains precision beyond the safe integer range", () => {
    const amount = decimal("9007199254740993.000000000000000001");
    const increment = decimal("0.000000000000000001");
    expect(amount.compare(decimal("9007199254740993"))).toBe(1);
    expect(
      decimal("-9007199254740993").compare(decimal("-9007199254740992")),
    ).toBe(-1);
    expect(amount.add(increment).format(18, "exact")).toBe(
      "9007199254740993.000000000000000002",
    );
    expect(
      amount.subtract(increment).compare(integer(9_007_199_254_740_993n)),
    ).toBe(0);
    expect(amount.multiply(decimal("-0.01")).format(20, "exact")).toBe(
      "-90071992547409.93000000000000000001",
    );
  });

  it("keeps recurring quotients exact and rejects zero divisors", () => {
    const third = integer(-1n).divide(integer(-3n));
    expect([third.numerator, third.denominator]).toEqual([1n, 3n]);
    expect(third.multiply(integer(3n)).format(0, "exact")).toBe("1");
    expect(third.format(18, "half-even")).toBe("0.333333333333333333");
    expect(() => ratio(0n, 0n)).toThrow(RangeError);
    expect(() => integer(2n).divide(decimal("-0.00"))).toThrow(RangeError);
    expect(() => integer(0n).divide(integer(0n))).toThrow(RangeError);
  });

  it("conserves a signed transfer, exact fractional allocations and ownership ratios", () => {
    const first = integer(9_007_199_254_740_993n);
    const second = integer(2n);
    const moved = integer(7n);
    const total = first.add(second);
    expect(first.subtract(moved).add(second.add(moved)).compare(total)).toBe(0);

    const firstAllocation = total.multiply(ratio(1n, 3n));
    const secondAllocation = total.multiply(ratio(2n, 3n));
    expect(firstAllocation.add(secondAllocation).compare(total)).toBe(0);
    expect(
      firstAllocation
        .divide(total)
        .add(secondAllocation.divide(total))
        .compare(integer(1n)),
    ).toBe(0);
  });

  it("satisfies order, inverse and distributive identities across a fixed grid of signed ratios", () => {
    for (let numerator = -8n; numerator <= 8n; numerator += 1n) {
      for (let denominator = 1n; denominator <= 7n; denominator += 1n) {
        const a = ratio(numerator, denominator);
        const b = ratio(denominator, numerator - 9n);
        const c = ratio(numerator + 1n, denominator + 1n);
        expect(a.compare(b) + b.compare(a)).toBe(0);
        expect(a.compare(c)).toBe(a.add(b).compare(c.add(b)));
        expect(a.add(b).subtract(b).compare(a)).toBe(0);
        expect(a.divide(b).multiply(b).compare(a)).toBe(0);
        expect(
          a.multiply(b.add(c)).compare(a.multiply(b).add(a.multiply(c))),
        ).toBe(0);
      }
    }
  });
});

describe("explicit rounding and formatting", () => {
  it.each<[RoundingMode, string, string]>([
    ["toward-zero", "2.5", "-2.5"],
    ["floor", "2.5", "-2.6"],
    ["ceil", "2.6", "-2.5"],
    ["half-away-from-zero", "2.6", "-2.6"],
    ["half-even", "2.6", "-2.6"],
  ])("rounds signed ties using %s", (mode, positive, negative) => {
    expect(decimal("2.55").format(1, mode)).toBe(positive);
    expect(decimal("-2.55").format(1, mode)).toBe(negative);
  });

  it("chooses the closest value for non-ties and the even scaled unit for half-even ties", () => {
    for (const sign of ["", "-"]) {
      expect(decimal(`${sign}2.4500`).format(1, "half-even")).toBe(
        `${sign}2.4`,
      );
      expect(decimal(`${sign}2.4501`).format(1, "half-even")).toBe(
        `${sign}2.5`,
      );
      expect(decimal(`${sign}2.4499`).format(1, "half-away-from-zero")).toBe(
        `${sign}2.4`,
      );
    }
    expect(decimal("-0.5").round(0, "half-even")).toBe(0n);
    expect(decimal("-0.5").round(0, "half-away-from-zero")).toBe(-1n);
  });

  it("handles decimal carry, zero, and fixed-point padding at the requested scale", () => {
    expect(decimal("9.995").format(2, "half-even")).toBe("10.00");
    expect(decimal("-9.995").format(2, "half-even")).toBe("-10.00");
    expect(decimal("-0.0001").format(2, "ceil")).toBe("0.00");
    expect(decimal("-0.0001").format(2, "floor")).toBe("-0.01");
    expect(decimal("-0.002").format(4, "exact")).toBe("-0.0020");
    expect(decimal("-2").format(0, "exact")).toBe("-2");
    expect(decimal("1.2300").round(2, "exact")).toBe(123n);
    expect(integer(1n).format(MAX_SCALE, "exact")).toBe(
      `1.${"0".repeat(MAX_SCALE)}`,
    );
  });

  it("rejects invalid scale or mode and denies rounding in exact mode", () => {
    const value = decimal("1.001");
    for (const invalid of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      MAX_SCALE + 1,
    ]) {
      expect(() => value.round(invalid, "floor")).toThrow(RangeError);
    }
    expect(() => value.round("2" as unknown as number, "floor")).toThrow(
      TypeError,
    );
    expect(() => value.format(2, undefined as unknown as RoundingMode)).toThrow(
      TypeError,
    );
    expect(() => value.round(2, "round" as RoundingMode)).toThrow(TypeError);
    expect(() => value.format(2, "exact")).toThrow(RangeError);
    expect(() => ratio(1n, 3n).format(MAX_SCALE, "exact")).toThrow(RangeError);
  });

  it("keeps directed and nearest rounding within the expected bounds for signed ratios", () => {
    const scale = 2;
    const factor = 10n ** BigInt(scale);
    for (let numerator = -15n; numerator <= 15n; numerator += 1n) {
      for (let denominator = 1n; denominator <= 9n; denominator += 1n) {
        const value = ratio(numerator, denominator);
        const floor = value.round(scale, "floor");
        const ceil = value.round(scale, "ceil");
        const nearest = value.round(scale, "half-even");
        const distance = nearest * denominator - numerator * factor;
        expect(ratio(floor, factor).compare(value)).toBeLessThanOrEqual(0);
        expect(ratio(ceil, factor).compare(value)).toBeGreaterThanOrEqual(0);
        expect(ceil - floor).toBeLessThanOrEqual(1n);
        expect(2n * distance).toBeLessThanOrEqual(denominator);
        expect(2n * distance).toBeGreaterThanOrEqual(-denominator);
        expect(ratio(-numerator, denominator).round(scale, "half-even")).toBe(
          -nearest,
        );
      }
    }
  });
});
