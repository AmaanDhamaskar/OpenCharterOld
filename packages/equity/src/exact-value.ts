export const MAX_DECIMAL_DIGITS = 128;
export const MAX_SCALE = 64;
export const MAX_COMPONENT_DIGITS = 512;

const componentLimit = 10n ** BigInt(MAX_COMPONENT_DIGITS);
const decimalPattern = /^([+-]?)([0-9]+)(?:\.([0-9]+))?$/;
const constructionKey = Symbol("ExactValue");

export type RoundingMode =
  | "exact"
  | "toward-zero"
  | "floor"
  | "ceil"
  | "half-away-from-zero"
  | "half-even";

function assertComponentSize(value: bigint): void {
  if (value <= -componentLimit || value >= componentLimit) {
    throw new RangeError("Exact value component exceeds the digit limit");
  }
}

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  left = absolute(left);
  right = absolute(right);
  while (right !== 0n) {
    const remainder = left % right;
    left = right;
    right = remainder;
  }
  return left;
}

/** An immutable exact number in reduced form with a positive denominator. */
export class ExactValue {
  readonly #numerator: bigint;
  readonly #denominator: bigint;

  private constructor(
    key: typeof constructionKey,
    numerator: bigint,
    denominator: bigint,
  ) {
    if (key !== constructionKey) {
      throw new TypeError("Use an ExactValue factory");
    }
    if (denominator === 0n) {
      throw new RangeError("Cannot divide by zero");
    }

    const commonDivisor = greatestCommonDivisor(numerator, denominator);
    const signedDivisor = denominator < 0n ? -commonDivisor : commonDivisor;
    this.#numerator = numerator / signedDivisor;
    this.#denominator = denominator / signedDivisor;
    assertComponentSize(this.#numerator);
    assertComponentSize(this.#denominator);
    Object.freeze(this);
  }

  static fromDecimal(input: string): ExactValue {
    if (typeof input !== "string") {
      throw new TypeError("Expected a decimal string");
    }
    if (input.length > MAX_DECIMAL_DIGITS + 2) {
      throw new RangeError("Decimal text exceeds the length limit");
    }
    const match = decimalPattern.exec(input);
    if (!match) {
      throw new SyntaxError("Invalid decimal string");
    }

    const [, sign, whole, fraction = ""] = match;
    if (
      whole.length + fraction.length > MAX_DECIMAL_DIGITS ||
      fraction.length > MAX_SCALE
    ) {
      throw new RangeError("Decimal exceeds the digit or scale limit");
    }

    const numerator = BigInt(whole + fraction);
    return new ExactValue(
      constructionKey,
      sign === "-" ? -numerator : numerator,
      10n ** BigInt(fraction.length),
    );
  }

  static fromInteger(value: bigint): ExactValue {
    return ExactValue.fromRatio(value, 1n);
  }

  static fromRatio(numerator: bigint, denominator: bigint): ExactValue {
    if (typeof numerator !== "bigint" || typeof denominator !== "bigint") {
      throw new TypeError("Expected bigint ratio components");
    }
    assertComponentSize(numerator);
    assertComponentSize(denominator);
    return new ExactValue(constructionKey, numerator, denominator);
  }

  get numerator(): bigint {
    return this.#numerator;
  }

  get denominator(): bigint {
    return this.#denominator;
  }

  compare(other: ExactValue): -1 | 0 | 1 {
    const left = this.#numerator * other.#denominator;
    const right = other.#numerator * this.#denominator;
    return left < right ? -1 : left > right ? 1 : 0;
  }

  add(other: ExactValue): ExactValue {
    return new ExactValue(
      constructionKey,
      this.#numerator * other.#denominator +
        other.#numerator * this.#denominator,
      this.#denominator * other.#denominator,
    );
  }

  subtract(other: ExactValue): ExactValue {
    return new ExactValue(
      constructionKey,
      this.#numerator * other.#denominator -
        other.#numerator * this.#denominator,
      this.#denominator * other.#denominator,
    );
  }

  multiply(other: ExactValue): ExactValue {
    return new ExactValue(
      constructionKey,
      this.#numerator * other.#numerator,
      this.#denominator * other.#denominator,
    );
  }

  divide(other: ExactValue): ExactValue {
    return new ExactValue(
      constructionKey,
      this.#numerator * other.#denominator,
      this.#denominator * other.#numerator,
    );
  }

  /** Returns the rounded count of units of 10^-scale. */
  round(scale: number, mode: RoundingMode): bigint {
    if (typeof scale !== "number") {
      throw new TypeError("Expected a numeric scale");
    }
    if (!Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) {
      throw new RangeError(
        "Scale must be an integer between zero and the scale limit",
      );
    }

    const scaled = this.#numerator * 10n ** BigInt(scale);
    const quotient = scaled / this.#denominator;
    const remainder = scaled % this.#denominator;

    switch (mode) {
      case "exact":
        if (remainder !== 0n) {
          throw new RangeError(
            "Value is not representable at the requested scale",
          );
        }
        return quotient;
      case "toward-zero":
        return quotient;
      case "floor":
        return remainder < 0n ? quotient - 1n : quotient;
      case "ceil":
        return remainder > 0n ? quotient + 1n : quotient;
      case "half-away-from-zero":
      case "half-even": {
        const distance = 2n * absolute(remainder);
        const roundTie = mode === "half-away-from-zero" || quotient % 2n !== 0n;
        if (
          distance > this.#denominator ||
          (distance === this.#denominator && roundTie)
        ) {
          return quotient + (remainder < 0n ? -1n : 1n);
        }
        return quotient;
      }
      default:
        throw new TypeError("Unknown rounding mode");
    }
  }

  format(scale: number, mode: RoundingMode): string {
    const rounded = this.round(scale, mode);
    const sign = rounded < 0n ? "-" : "";
    const digits = absolute(rounded)
      .toString()
      .padStart(scale + 1, "0");
    if (scale === 0) {
      return sign + digits;
    }
    return `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  }
}
