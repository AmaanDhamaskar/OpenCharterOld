import { ExactValue, type RoundingMode } from "./exact-value.ts";

type DayCount =
  | { readonly convention: "ACTUAL_365" | "ACTUAL_360" }
  | {
      readonly convention: "30_360";
      readonly variant: "30E/360" | "30/360 Bond Basis";
    };

type Accrual =
  | { readonly method: "SIMPLE" }
  | {
      readonly method: "COMPOUNDING";
      readonly capitalizationDates: readonly string[];
    };

type MoneyInput<Amount = string> = {
  readonly amount: Amount;
  readonly currency: string;
};
type Money = { readonly amount: ExactValue; readonly currency: string };
type PriceSource = "round" | "cap" | "discount";
type Candidate = { readonly source: PriceSource; readonly amount: ExactValue };

export interface NoteConversionInput {
  readonly principal: MoneyInput;
  readonly annualRate: string;
  readonly accrualStart: string;
  readonly conversionDate: string;
  readonly dayCount: DayCount;
  readonly accrual: Accrual;
  readonly interestTreatment: "convert" | "exclude";
  readonly roundPrice: MoneyInput<string | ExactValue>;
  readonly cap: {
    readonly valuation: MoneyInput;
    readonly capitalizationShares: bigint;
  } | null;
  readonly discountRate: string | null;
  readonly priceChoice: PriceSource | "lowest";
  readonly shareRounding: RoundingMode;
}

export interface NoteConversionResult {
  readonly accruedInterest: Money;
  readonly unconvertedInterest: Money;
  readonly conversionBasis: Money;
  readonly conversionPrice: Money & { readonly per: "share" };
  readonly priceSources: readonly PriceSource[];
  readonly exactShares: ExactValue;
  readonly shares: bigint;
  readonly shareResidual: {
    readonly amount: ExactValue;
    readonly unit: "shares";
  };
  readonly moneyResidual: Money;
}

interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly ordinal: number;
}

const MONTH_LENGTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const DAYS_BEFORE_MONTH = [
  0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334,
];
const MAX_CAPITALIZATION_DATES = 120;
const ZERO = ExactValue.fromInteger(0n);
const ONE = ExactValue.fromInteger(1n);
const MONEY_FIELDS = ["amount", "currency"];

function inspectTerm<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new RangeError("Could not inspect note conversion terms");
  }
}

function captureTermFields<T extends object>(
  input: T,
  label: string,
  allowed: readonly string[],
): { -readonly [Key in keyof T]: T[Key] } {
  if (typeof input !== "object" || input === null) {
    throw new RangeError(`${label} must be a plain object`);
  }
  const prototype: unknown = inspectTerm(() => Object.getPrototypeOf(input));
  if (prototype !== Object.prototype && prototype !== null) {
    throw new RangeError(`${label} must be a plain object`);
  }

  const captured: Record<string, unknown> = Object.create(null);
  for (const key of inspectTerm(() => Reflect.ownKeys(input))) {
    if (typeof key !== "string" || !allowed.includes(key)) {
      throw new RangeError(`${label} contains an unsupported field`);
    }
    const property = inspectTerm(() =>
      Object.getOwnPropertyDescriptor(input, key),
    );
    if (!property || !Object.hasOwn(property, "value")) {
      throw new RangeError(`${label} must contain only data properties`);
    }
    captured[key] = property.value;
  }
  return captured as { -readonly [Key in keyof T]: T[Key] };
}

function captureTerms(input: NoteConversionInput): NoteConversionInput {
  const terms = captureTermFields(input, "Note conversion input", [
    "principal",
    "annualRate",
    "accrualStart",
    "conversionDate",
    "dayCount",
    "accrual",
    "interestTreatment",
    "roundPrice",
    "cap",
    "discountRate",
    "priceChoice",
    "shareRounding",
  ]);
  terms.principal = captureTermFields(
    terms.principal,
    "Principal",
    MONEY_FIELDS,
  );
  terms.roundPrice = captureTermFields(
    terms.roundPrice,
    "Round price",
    MONEY_FIELDS,
  );
  if (terms.cap !== null && terms.cap !== undefined) {
    const cap = captureTermFields(terms.cap, "Cap", [
      "valuation",
      "capitalizationShares",
    ]);
    cap.valuation = captureTermFields(
      cap.valuation,
      "Cap valuation",
      MONEY_FIELDS,
    );
    terms.cap = cap;
  }

  terms.dayCount = captureTermFields(terms.dayCount, "Day count", [
    "convention",
    "variant",
  ]);
  if (
    terms.dayCount.convention !== "30_360" &&
    Object.hasOwn(terms.dayCount, "variant")
  ) {
    throw new RangeError("A day-count variant requires 30_360");
  }

  terms.accrual = captureTermFields(terms.accrual, "Accrual", [
    "method",
    "capitalizationDates",
  ]);
  if (
    terms.accrual.method !== "COMPOUNDING" &&
    Object.hasOwn(terms.accrual, "capitalizationDates")
  ) {
    throw new RangeError("Capitalization dates require COMPOUNDING accrual");
  }
  return terms;
}

function civilDate(value: unknown): CivilDate {
  if (
    typeof value !== "string" ||
    value.length !== 10 ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)
  ) {
    throw new RangeError("Expected a civil date in YYYY-MM-DD format");
  }

  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > MONTH_LENGTH[month - 1] + Number(leap && month === 2)
  ) {
    throw new RangeError("Invalid civil date");
  }

  const previousYear = year - 1;
  const ordinal =
    365 * previousYear +
    Math.floor(previousYear / 4) -
    Math.floor(previousYear / 100) +
    Math.floor(previousYear / 400) +
    DAYS_BEFORE_MONTH[month - 1] +
    Number(leap && month > 2) +
    day;
  return { year, month, day, ordinal };
}

function yearFraction(
  start: CivilDate,
  end: CivilDate,
  dayCount: DayCount,
): ExactValue {
  switch (dayCount?.convention) {
    case "ACTUAL_365":
      return ExactValue.fromRatio(BigInt(end.ordinal - start.ordinal), 365n);
    case "ACTUAL_360":
      return ExactValue.fromRatio(BigInt(end.ordinal - start.ordinal), 360n);
    case "30_360": {
      const startDay = Math.min(start.day, 30);
      let endDay: number;
      switch (dayCount.variant) {
        case "30E/360":
          endDay = Math.min(end.day, 30);
          break;
        case "30/360 Bond Basis":
          endDay = startDay === 30 ? Math.min(end.day, 30) : end.day;
          break;
        default:
          throw new RangeError("Unsupported 30/360 variant");
      }
      const days =
        360 * (end.year - start.year) +
        30 * (end.month - start.month) +
        endDay -
        startDay;
      return ExactValue.fromRatio(BigInt(days), 360n);
    }
    default:
      throw new RangeError("Unsupported day-count convention");
  }
}

function accrue(
  input: NoteConversionInput,
  principal: ExactValue,
  rate: ExactValue,
): ExactValue {
  let start = civilDate(input.accrualStart);
  const end = civilDate(input.conversionDate);
  if (end.ordinal < start.ordinal) {
    throw new RangeError("Conversion date precedes accrual start");
  }

  let balance = principal;
  switch (input.accrual?.method) {
    case "SIMPLE":
      break;
    case "COMPOUNDING": {
      const { capitalizationDates } = input.accrual;
      if (
        !inspectTerm(() => Array.isArray(capitalizationDates)) ||
        inspectTerm(() => Object.getPrototypeOf(capitalizationDates)) !==
          Array.prototype
      ) {
        throw new RangeError("Expected a bounded list of capitalization dates");
      }
      const length = inspectTerm(() =>
        Object.getOwnPropertyDescriptor(capitalizationDates, "length"),
      );
      const count: unknown = length?.value;
      if (
        typeof count !== "number" ||
        !Number.isInteger(count) ||
        count < 0 ||
        count > MAX_CAPITALIZATION_DATES
      ) {
        throw new RangeError("Expected a bounded list of capitalization dates");
      }
      const keys = new Set(
        inspectTerm(() => Reflect.ownKeys(capitalizationDates)),
      );
      if (keys.size !== count + 1) {
        throw new RangeError(
          "Expected only date entries in capitalization dates",
        );
      }
      for (let index = 0; index < count; index++) {
        const key = String(index);
        const entry = inspectTerm(() =>
          Object.getOwnPropertyDescriptor(capitalizationDates, key),
        );
        if (!keys.has(key) || !entry || !Object.hasOwn(entry, "value")) {
          throw new RangeError(
            "Expected only date entries in capitalization dates",
          );
        }
        const date = civilDate(entry.value);
        if (date.ordinal <= start.ordinal || date.ordinal >= end.ordinal) {
          throw new RangeError(
            "Capitalization dates must increase within the accrual period",
          );
        }
        const periodRate = rate.multiply(
          yearFraction(start, date, input.dayCount),
        );
        balance = balance.multiply(ONE.add(periodRate));
        start = date;
      }
      break;
    }
    default:
      throw new RangeError("Unsupported accrual method");
  }

  const finalRate = rate.multiply(yearFraction(start, end, input.dayCount));
  return balance.multiply(ONE.add(finalRate)).subtract(principal);
}

function amountInCurrency<Amount>(
  input: MoneyInput<Amount>,
  currency: string,
): Amount {
  if (input?.currency !== currency) {
    throw new RangeError("Note amounts must use one currency");
  }
  return input.amount;
}

function positiveAmount(amount: ExactValue): ExactValue {
  if (amount.numerator <= 0n) {
    throw new RangeError(
      "Note principal, round price and valuation cap must be positive",
    );
  }
  return amount;
}

function positiveMoney(input: MoneyInput, currency: string): ExactValue {
  return positiveAmount(
    ExactValue.fromDecimal(amountInCurrency(input, currency)),
  );
}

function readRoundPrice(amount: string | ExactValue): ExactValue {
  if (typeof amount === "string") {
    return ExactValue.fromDecimal(amount);
  }
  try {
    // Multiplication by one reads the class's private ratio fields without
    // invoking any methods or getters on the supplied object.
    return ONE.multiply(amount);
  } catch {
    throw new TypeError(
      "Round price must be a decimal string or an ExactValue",
    );
  }
}

function choosePrice(
  input: NoteConversionInput,
  currency: string,
): { amount: ExactValue; sources: readonly PriceSource[] } {
  const round = positiveAmount(
    readRoundPrice(amountInCurrency(input.roundPrice, currency)),
  );
  const candidates: Candidate[] = [{ source: "round", amount: round }];
  if (input.cap !== null) {
    const valuation = positiveMoney(input.cap?.valuation, currency);
    const shares = input.cap.capitalizationShares;
    if (typeof shares !== "bigint" || shares <= 0n) {
      throw new RangeError(
        "Cap capitalization must be a positive whole share count",
      );
    }
    candidates.push({
      source: "cap",
      amount: valuation.divide(ExactValue.fromInteger(shares)),
    });
  }
  if (input.discountRate !== null) {
    const discount = ExactValue.fromDecimal(input.discountRate);
    if (discount.numerator < 0n || discount.compare(ONE) >= 0) {
      throw new RangeError("Discount rate must be at least zero and below one");
    }
    candidates.push({
      source: "discount",
      amount: round.multiply(ONE.subtract(discount)),
    });
  }

  if (input.priceChoice === "lowest") {
    const lowest = candidates.reduce((best, candidate) =>
      candidate.amount.compare(best.amount) < 0 ? candidate : best,
    );
    const sources = candidates
      .filter(({ amount }) => amount.compare(lowest.amount) === 0)
      .map(({ source }) => source);
    return { amount: lowest.amount, sources };
  }

  const selected = candidates.find(
    ({ source }) => source === input.priceChoice,
  );
  if (!selected) {
    throw new RangeError(
      "Conversion price choice is unsupported or missing its terms",
    );
  }
  return { amount: selected.amount, sources: [selected.source] };
}

/** Calculate a conversion from confirmed terms for one note. */
export function convertNote(terms: NoteConversionInput): NoteConversionResult {
  const input = captureTerms(terms);
  const currency = input.principal?.currency;
  if (
    typeof currency !== "string" ||
    currency.length !== 3 ||
    !/^[A-Z]{3}$/.test(currency)
  ) {
    throw new RangeError("Expected a three-letter uppercase currency code");
  }
  const principal = positiveMoney(input.principal, currency);
  const rate = ExactValue.fromDecimal(input.annualRate);
  if (rate.numerator < 0n) {
    throw new RangeError("Annual interest rate must be nonnegative");
  }
  const { amount: price, sources } = choosePrice(input, currency);
  const interest = accrue(input, principal, rate);

  let basis: ExactValue;
  switch (input.interestTreatment) {
    case "convert":
      basis = principal.add(interest);
      break;
    case "exclude":
      basis = principal;
      break;
    default:
      throw new RangeError("Unsupported accrued interest treatment");
  }

  const exactShares = basis.divide(price);
  const shares = exactShares.round(0, input.shareRounding);
  const issued = ExactValue.fromInteger(shares);
  return {
    accruedInterest: { amount: interest, currency },
    unconvertedInterest: {
      amount: input.interestTreatment === "exclude" ? interest : ZERO,
      currency,
    },
    conversionBasis: { amount: basis, currency },
    conversionPrice: { amount: price, currency, per: "share" },
    priceSources: sources,
    exactShares,
    shares,
    shareResidual: { amount: exactShares.subtract(issued), unit: "shares" },
    moneyResidual: { amount: basis.subtract(price.multiply(issued)), currency },
  };
}
