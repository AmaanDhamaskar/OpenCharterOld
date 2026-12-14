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

function capPrice(cap: Cap, base: ExactValue, pool: ExactValue): Price {
  if (cap.basis !== "pre-money" && cap.basis !== "post-money") {
    throw new TypeError("Unknown SAFE cap basis");
  }
  const includedPool = wholeShares(cap.poolIncreaseIncludedShares);
  if (includedPool.compare(pool) > 0) {
    throw new RangeError(
      "SAFE cap pool inclusion exceeds the round pool increase",
    );
  }
  return {
    reason: "cap",
    valuation: positive(cap.valuation),
    base: base.add(includedPool),
    includesConversions: cap.basis === "post-money",
  };
}

function prepareTerms(
  terms: Terms,
  base: ExactValue,
  pool: ExactValue,
  round: Price,
) {
  const cap = terms.cap === null ? null : capPrice(terms.cap, base, pool);
  if (terms.discountRate === null) return { cap, financing: round };
  const discount = ExactValue.fromDecimal(terms.discountRate);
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
  base: ExactValue,
  pool: ExactValue,
  round: Price,
): PreparedInstrument {
  const purchase = positive(instrument.purchaseAmount);
  const original = prepareTerms(instrument.terms, base, pool, round);
  const election = instrument.mfn;
  if (
    election !== null &&
    !(
      (election?.decision === "adopt" && election.terms) ||
      (election?.decision === "decline" && !("terms" in election))
    )
  ) {
    throw new TypeError("Invalid SAFE MFN election");
  }
  const terms =
    election?.decision === "adopt"
      ? prepareTerms(election.terms, base, pool, round)
      : original;
  return {
    id: instrument.id,
    mfnElection: election?.decision ?? null,
    cap: terms.cap && candidate(terms.cap, purchase),
    financing: candidate(terms.financing, purchase),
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
  input: SafeConversionInput,
) {
  return instruments.map((instrument) => {
    const selected = select(instrument, conversions, input.tieBreak);
    return {
      instrument,
      ...selected,
      wholeShares: selected.shares.round(0, input.rounding),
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
  if (
    !Array.isArray(input.instruments) ||
    input.instruments.length > maxInstruments ||
    (input.rounding !== "floor" && input.rounding !== "exact") ||
    (input.tieBreak !== "cap" && input.tieBreak !== "financing") ||
    typeof input.round.includeSafeConversions !== "boolean"
  ) {
    throw new TypeError("Invalid SAFE scenario options");
  }

  const base = positive(input.existingFullyDilutedShares);
  base.round(0, "exact");
  const pool = wholeShares(input.round.poolIncreaseShares);
  const round: Price = {
    reason: "round",
    valuation: positive(input.round.preMoneyValuation),
    base: base.add(pool),
    includesConversions: input.round.includeSafeConversions,
  };

  const seen = new Set<string>();
  for (const { id } of input.instruments) {
    if (
      typeof id !== "string" ||
      id.length > 128 ||
      !id.trim() ||
      seen.has(id)
    ) {
      throw new TypeError("Invalid or duplicate SAFE identifier");
    }
    seen.add(id);
  }
  const instruments = [...input.instruments]
    .sort((left, right) => (left.id < right.id ? -1 : 1))
    .map((instrument) => prepareInstrument(instrument, base, pool, round));

  const fractional = solveFractional(instruments, input.tieBreak);
  let conversions = sumGrants(conversionGrants(instruments, fractional, input));
  // Start from the individual floors of the exact solution and work down to
  // the greatest whole-share solution consistent with its own quotes.
  for (let step = 0; step < maxRoundingSteps; step++) {
    const grants = conversionGrants(instruments, conversions, input);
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
