import { ExactValue } from "./exact-value.ts";

type Cap = {
  readonly valuation: string;
  readonly basis: "pre-money" | "post-money";
  readonly poolIncreaseIncludedShares: string;
};

type Terms = {
  readonly cap: Cap | null;
  readonly discountRate: string | null;
};

type Instrument = {
  readonly id: string;
  readonly purchaseAmount: string;
  readonly terms: Terms;
  readonly mfn:
    | { readonly decision: "decline"; readonly terms?: never }
    | { readonly decision: "adopt"; readonly terms: Terms }
    | null;
};

export type SafeConversionInput = {
  readonly existingFullyDilutedShares: string;
  readonly round: {
    readonly preMoneyValuation: string;
    readonly poolIncreaseShares: string;
    readonly includeSafeConversions: boolean;
  };
  readonly instruments: readonly Instrument[];
  readonly rounding: "floor" | "exact";
  readonly tieBreak: "cap" | "financing";
};

type Price = {
  readonly reason: "cap" | "discount" | "round";
  readonly valuation: ExactValue;
  readonly base: ExactValue;
  readonly includesConversions: boolean;
};

type Candidate = Price & {
  readonly slope: ExactValue;
  readonly intercept: ExactValue;
};

type PreparedInstrument = {
  readonly id: string;
  readonly mfnElection: "decline" | "adopt" | null;
  readonly cap: Candidate | null;
  readonly financing: Candidate;
};

const zero = ExactValue.fromInteger(0n);
const one = ExactValue.fromInteger(1n);
const maxInstruments = 64;
const maxRoundingSteps = 128;

function positive(decimal: string): ExactValue {
  const value = ExactValue.fromDecimal(decimal);
  if (value.compare(zero) <= 0) {
    throw new RangeError("SAFE amounts and valuations must be positive");
  }
  return value;
}

function wholeShares(decimal: string): ExactValue {
  const value = ExactValue.fromDecimal(decimal);
  if (value.denominator !== 1n || value.compare(zero) < 0) {
    throw new RangeError(
      "SAFE capitalization requires nonnegative whole shares",
    );
  }
  return value;
}

function candidate(price: Price, purchase: ExactValue): Candidate {
  const rate = purchase.divide(price.valuation);
  return {
    ...price,
    slope: price.includesConversions ? rate : zero,
    intercept: rate.multiply(price.base),
  };
}

function validateFields(
  value: unknown,
  fields: readonly string[],
  message: string,
): void {
  if (typeof value !== "object" || value === null) {
    throw new TypeError(message);
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  const keys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.length !== fields.length ||
    keys.some((key) => typeof key !== "string" || !fields.includes(key))
  ) {
    throw new TypeError(message);
  }
}

function capPrice(cap: Cap, base: ExactValue, pool: ExactValue): Price {
  validateFields(
    cap,
    ["valuation", "basis", "poolIncreaseIncludedShares"],
    "Unsupported or missing SAFE cap fields",
  );
  const { basis, valuation, poolIncreaseIncludedShares } = cap;
  if (basis !== "pre-money" && basis !== "post-money") {
    throw new TypeError("Unknown SAFE cap basis");
  }
  const includedPool = wholeShares(poolIncreaseIncludedShares);
  if (includedPool.compare(pool) > 0) {
    throw new RangeError(
      "SAFE cap pool inclusion exceeds the round pool increase",
    );
  }
  return {
    reason: "cap",
    valuation: positive(valuation),
    base: base.add(includedPool),
    includesConversions: basis === "post-money",
  };
}

function prepareTerms(
  terms: Terms,
  base: ExactValue,
  pool: ExactValue,
  round: Price,
) {
  validateFields(
    terms,
    ["cap", "discountRate"],
    "Unsupported or missing SAFE term fields",
  );
  const { cap: capTerms, discountRate } = terms;
  const cap = capTerms === null ? null : capPrice(capTerms, base, pool);
  if (discountRate === null) return { cap, financing: round };
  const discount = ExactValue.fromDecimal(discountRate);
  if (discount.compare(zero) <= 0 || discount.compare(one) >= 0) {
    throw new RangeError(
      "SAFE discount must be greater than zero and less than one",
    );
  }
  return {
    cap,
    financing: {
      ...round,
      reason: "discount" as const,
      valuation: round.valuation.multiply(one.subtract(discount)),
    },
  };
}

function prepareInstrument(
  instrument: Instrument,
  seen: Set<string>,
  base: ExactValue,
  pool: ExactValue,
  round: Price,
): PreparedInstrument {
  validateFields(
    instrument,
    ["id", "purchaseAmount", "terms", "mfn"],
    "Unsupported or missing SAFE instrument fields",
  );
  const { id, purchaseAmount, terms, mfn } = instrument;
  if (typeof id !== "string" || id.length > 128 || !id.trim() || seen.has(id)) {
    throw new TypeError("Invalid or duplicate SAFE identifier");
  }
  seen.add(id);
  const purchase = positive(purchaseAmount);
  let preparedTerms = prepareTerms(terms, base, pool, round);
  let decision: PreparedInstrument["mfnElection"] = null;
  if (mfn !== null) {
    if (typeof mfn !== "object" || !Object.hasOwn(mfn, "decision")) {
      throw new TypeError("Invalid SAFE MFN election");
    }
    const { decision: requested } = mfn;
    if (requested === "adopt") {
      validateFields(mfn, ["decision", "terms"], "Invalid SAFE MFN election");
      preparedTerms = prepareTerms(mfn.terms, base, pool, round);
    } else if (requested === "decline") {
      validateFields(mfn, ["decision"], "Invalid SAFE MFN election");
    } else {
      throw new TypeError("Invalid SAFE MFN election");
    }
    decision = requested;
  }
  return {
    id,
    mfnElection: decision,
    cap: preparedTerms.cap && candidate(preparedTerms.cap, purchase),
    financing: candidate(preparedTerms.financing, purchase),
  };
}

function entitlement(branch: Candidate, conversions: ExactValue): ExactValue {
  return branch.intercept.add(branch.slope.multiply(conversions));
}

function select(
  instrument: PreparedInstrument,
  conversions: ExactValue,
  tieBreak: SafeConversionInput["tieBreak"],
) {
  const financingShares = entitlement(instrument.financing, conversions);
  if (instrument.cap) {
    const capShares = entitlement(instrument.cap, conversions);
    const comparison = capShares.compare(financingShares);
    if (comparison > 0 || (comparison === 0 && tieBreak === "cap")) {
      return { branch: instrument.cap, shares: capShares };
    }
  }
  return { branch: instrument.financing, shares: financingShares };
}

function solveFractional(
  instruments: readonly PreparedInstrument[],
  tieBreak: SafeConversionInput["tieBreak"],
): ExactValue {
  // A combination with slope >= 1 has positive intercept and rules out a finite solution.
  const maxSlope = instruments.reduce((sum, { cap, financing }) => {
    const slope =
      cap && cap.slope.compare(financing.slope) > 0
        ? cap.slope
        : financing.slope;
    return sum.add(slope);
  }, zero);
  if (maxSlope.compare(one) >= 0) {
    throw new RangeError("SAFE conversion has infeasible ownership");
  }

  let conversions = zero;
  // Solve the currently winning affine lines. A step can only move forward,
  // and each instrument's two lines can cross at most once.
  for (let step = 0; step <= instruments.length + 1; step++) {
    let shares = zero;
    let slope = zero;
    for (const instrument of instruments) {
      const selected = select(instrument, conversions, tieBreak);
      shares = shares.add(selected.shares);
      slope = slope.add(selected.branch.slope);
    }
    const gap = shares.subtract(conversions);
    if (gap.compare(zero) === 0) return conversions;
    conversions = conversions.add(gap.divide(one.subtract(slope)));
  }
  throw new RangeError("SAFE fractional conversion did not converge");
}

function capitalization(price: Price, conversions: ExactValue): ExactValue {
  return price.includesConversions ? price.base.add(conversions) : price.base;
}

function quote(price: Price, conversions: ExactValue): ExactValue {
  return price.valuation.divide(capitalization(price, conversions));
}

function conversionGrants(
  instruments: readonly PreparedInstrument[],
  conversions: ExactValue,
  tieBreak: SafeConversionInput["tieBreak"],
  rounding: SafeConversionInput["rounding"],
) {
  return instruments.map((instrument) => {
    const selected = select(instrument, conversions, tieBreak);
    return {
      instrument,
      ...selected,
      wholeShares: selected.shares.round(0, rounding),
    };
  });
}

function sumGrants(grants: ReturnType<typeof conversionGrants>): ExactValue {
  return ExactValue.fromInteger(
    grants.reduce((sum, grant) => sum + grant.wholeShares, 0n),
  );
}

/** Computes the deterministic SAFE conversions and exact financing quote for a scenario. */
export function convertSafes(input: SafeConversionInput) {
  validateFields(
    input,
    [
      "existingFullyDilutedShares",
      "round",
      "instruments",
      "rounding",
      "tieBreak",
    ],
    "Unsupported or missing SAFE scenario fields",
  );
  const { instruments: supplied, rounding, tieBreak } = input;
  const instrumentCount = Array.isArray(supplied) ? supplied.length : -1;
  if (
    !Number.isInteger(instrumentCount) ||
    instrumentCount < 0 ||
    instrumentCount > maxInstruments ||
    (rounding !== "floor" && rounding !== "exact") ||
    (tieBreak !== "cap" && tieBreak !== "financing")
  ) {
    throw new TypeError("Invalid SAFE scenario options");
  }
  const { existingFullyDilutedShares, round: suppliedRound } = input;
  validateFields(
    suppliedRound,
    ["preMoneyValuation", "poolIncreaseShares", "includeSafeConversions"],
    "Unsupported or missing SAFE round fields",
  );
  const { preMoneyValuation, poolIncreaseShares, includeSafeConversions } =
    suppliedRound;
  if (typeof includeSafeConversions !== "boolean") {
    throw new TypeError("Invalid SAFE scenario options");
  }
  const base = positive(existingFullyDilutedShares);
  base.round(0, "exact");
  const pool = wholeShares(poolIncreaseShares);
  const round: Price = {
    reason: "round",
    valuation: positive(preMoneyValuation),
    base: base.add(pool),
    includesConversions: includeSafeConversions,
  };

  const seen = new Set<string>();
  const instruments: PreparedInstrument[] = [];
  // Bound reads by the captured length even when the input defines an iterator.
  for (let index = 0; index < instrumentCount; index++) {
    if (!Object.hasOwn(supplied, index)) {
      throw new TypeError(
        "The SAFE instrument list must have an own entry at each index",
      );
    }
    instruments.push(
      prepareInstrument(supplied[index], seen, base, pool, round),
    );
  }
  instruments.sort((left, right) => (left.id < right.id ? -1 : 1));

  const fractional = solveFractional(instruments, tieBreak);
  let conversions = sumGrants(
    conversionGrants(instruments, fractional, tieBreak, rounding),
  );
  // Start from the individual floors of the exact solution and work down to
  // the greatest whole-share solution consistent with its own quotes.
  for (let step = 0; step < maxRoundingSteps; step++) {
    const grants = conversionGrants(
      instruments,
      conversions,
      tieBreak,
      rounding,
    );
    const total = sumGrants(grants);
    if (total.compare(conversions) === 0) {
      return {
        fractionalConversionCapitalizationShares: base.add(fractional),
        conversionCapitalizationShares: base.add(total).numerator,
        roundCapitalizationShares: capitalization(round, total).numerator,
        roundPrice: quote(round, total),
        conversions: grants.map(
          ({ instrument, branch, shares, wholeShares }) => ({
            id: instrument.id,
            mfnElection: instrument.mfnElection,
            reason: branch.reason,
            price: quote(branch, total),
            capPrice: instrument.cap && quote(instrument.cap, total),
            wholeShares,
            unissuedFractionalShares: shares.subtract(
              ExactValue.fromInteger(wholeShares),
            ),
          }),
        ),
      };
    }
    conversions = total;
  }
  throw new RangeError(
    "SAFE whole-share conversion did not converge within the step limit",
  );
}
