import { ExactValue } from "./exact-value.ts";

const maxShares = 10n ** 128n - 1n;
const zero = ExactValue.fromInteger(0n);
const one = ExactValue.fromInteger(1n);

export interface PoolTopUpInput {
  timing: "pre-money" | "post-money";
  existingHolderShares: bigint;
  reservedShares: bigint;
  grantedShares: bigint;
  preMoneyValuation: string;
  investmentBudget: string;
  targetAvailableFraction: string;
  issuanceRounding: "floor";
}

const inputFields = {
  timing: true,
  existingHolderShares: true,
  reservedShares: true,
  grantedShares: true,
  preMoneyValuation: true,
  investmentBudget: true,
  targetAvailableFraction: true,
  issuanceRounding: true,
} satisfies Record<keyof PoolTopUpInput, true>;

interface PoolSnapshot {
  existingHolderShares: bigint;
  grantedShares: bigint;
  newInvestorShares: bigint;
  reservedShares: bigint;
  availableShares: bigint;
  fullyDilutedShares: bigint;
  ownership: {
    existingHolders: ExactValue;
    granted: ExactValue;
    newInvestor: ExactValue;
    available: ExactValue;
  };
}

interface PoolTopUpResult {
  topUpShares: bigint;
  pricingShares: bigint;
  pricePerShare: ExactValue;
  exactInvestorEntitlement: ExactValue;
  investmentUsed: ExactValue;
  unspentInvestment: ExactValue;
  before: PoolSnapshot;
  after: PoolSnapshot;
}

function validateShares(shares: bigint): void {
  if (typeof shares !== "bigint") {
    throw new TypeError("Expected whole shares as bigint");
  }
  if (shares < 0n || shares > maxShares) {
    throw new RangeError("Share count is outside the supported range");
  }
}

function snapshot(
  existingHolderShares: bigint,
  grantedShares: bigint,
  availableShares: bigint,
  newInvestorShares: bigint,
): PoolSnapshot {
  const fullyDilutedShares =
    existingHolderShares + grantedShares + availableShares + newInvestorShares;
  validateShares(fullyDilutedShares);
  const fraction = (shares: bigint) =>
    ExactValue.fromRatio(shares, fullyDilutedShares);

  return {
    existingHolderShares,
    grantedShares,
    newInvestorShares,
    reservedShares: grantedShares + availableShares,
    availableShares,
    fullyDilutedShares,
    ownership: {
      existingHolders: fraction(existingHolderShares),
      granted: fraction(grantedShares),
      newInvestor: fraction(newInvestorShares),
      available: fraction(availableShares),
    },
  };
}

// Sum floor((slope * i + offset) / divisor) for 0 <= i < count.
function floorSum(
  count: bigint,
  divisor: bigint,
  slope: bigint,
  offset: bigint,
): bigint {
  const offsetWhole = ExactValue.fromRatio(offset, divisor).round(0, "floor");
  let sum = count * offsetWhole;
  offset -= offsetWhole * divisor;

  // Strip whole parts, then exchange axes to count the remaining lattice points.
  // The divisors follow the Euclidean algorithm, independent of the share count.
  for (;;) {
    sum += ((count * (count - 1n)) / 2n) * (slope / divisor);
    sum += count * (offset / divisor);
    slope %= divisor;
    offset %= divisor;
    const end = slope * count + offset;
    if (end < divisor) return sum;
    count = end / divisor;
    offset = end % divisor;
    [divisor, slope] = [slope, divisor];
  }
}

function preMoneyTopUp(
  baseShares: bigint,
  availableShares: bigint,
  investmentRatio: ExactValue,
  target: ExactValue,
): bigint {
  const baseIssue = investmentRatio
    .multiply(ExactValue.fromInteger(baseShares))
    .round(0, "floor");
  if (
    ExactValue.fromRatio(availableShares, baseShares + baseIssue).compare(
      target,
    ) >= 0
  ) {
    return 0n;
  }

  const held = ExactValue.fromInteger(baseShares - availableShares);
  const gap = one.subtract(target.multiply(one.add(investmentRatio)));
  if (gap.compare(zero) <= 0) {
    throw new RangeError("Pre-money pool target is infeasible");
  }

  // Issuance rounding can compensate for strictly less than target shares in
  // the linear inequality gap * pricingShares >= held.
  const earliest = held.subtract(target).divide(gap).round(0, "floor") + 1n;
  const guaranteed = held.divide(gap).round(0, "ceil");
  const first = earliest > baseShares ? earliest : baseShares;
  let low = first;
  let high = guaranteed > maxShares ? maxShares + 1n : guaranteed;

  const { numerator: targetNumerator, denominator: targetDenominator } = target;
  const allowedSlope = targetDenominator - targetNumerator;
  const allowedOffset =
    allowedSlope * first - targetDenominator * held.numerator;
  const { numerator: issueSlope, denominator: issueDivisor } = investmentRatio;

  // Within the band, allowed issuance minus actual issuance is either -1 or 0.
  // Count successful candidates in a prefix so jumps in issuance cannot hide an
  // earlier success from the search.
  while (low < high) {
    const middle = (low + high) / 2n;
    const count = middle - first + 1n;
    const hits =
      count +
      floorSum(count, targetNumerator, allowedSlope, allowedOffset) -
      floorSum(count, issueDivisor, issueSlope, issueSlope * first);
    if (hits > 0n) high = middle;
    else low = middle + 1n;
  }

  validateShares(low);
  return low - baseShares;
}

function postMoneyTopUp(
  before: PoolSnapshot,
  newInvestorShares: bigint,
  target: ExactValue,
): bigint {
  const afterInvestment = ExactValue.fromInteger(
    before.fullyDilutedShares + newInvestorShares,
  );
  const shortfall = target
    .multiply(afterInvestment)
    .subtract(ExactValue.fromInteger(before.availableShares));
  if (shortfall.compare(zero) <= 0) return 0n;
  return shortfall.divide(one.subtract(target)).round(0, "ceil");
}

/** Projects one pool increase and one aggregate investor budget in a simulation. */
export function calculatePoolTopUp(input: PoolTopUpInput): PoolTopUpResult {
  if (input === null || typeof input !== "object") {
    throw new TypeError("Expected pool top-up terms");
  }
  const fields = Reflect.ownKeys(input);
  if (
    fields.length !== Object.keys(inputFields).length ||
    fields.some((field) => !Object.hasOwn(inputFields, field))
  ) {
    throw new TypeError("Expected exactly the pool top-up terms");
  }
  // Capture each term once so calculation uses the values that were validated.
  const {
    timing,
    existingHolderShares,
    reservedShares,
    grantedShares,
    preMoneyValuation,
    investmentBudget,
    targetAvailableFraction,
    issuanceRounding,
  } = input;
  if (timing !== "pre-money" && timing !== "post-money") {
    throw new TypeError("Expected explicit pool top-up timing");
  }
  if (issuanceRounding !== "floor") {
    throw new TypeError(
      "Expected explicit floor rounding for investor issuance",
    );
  }
  validateShares(existingHolderShares);
  validateShares(reservedShares);
  validateShares(grantedShares);
  if (
    reservedShares < grantedShares ||
    existingHolderShares + grantedShares === 0n
  ) {
    throw new RangeError(
      "Expected a consistent pool and positive holder shares",
    );
  }

  const valuation = ExactValue.fromDecimal(preMoneyValuation);
  const budget = ExactValue.fromDecimal(investmentBudget);
  const target = ExactValue.fromDecimal(targetAvailableFraction);
  if (
    valuation.compare(zero) <= 0 ||
    budget.compare(zero) < 0 ||
    target.compare(zero) < 0 ||
    target.compare(one) >= 0
  ) {
    throw new RangeError(
      "Valuation, budget or pool target is outside the supported range",
    );
  }

  const available = reservedShares - grantedShares;
  const before = snapshot(existingHolderShares, grantedShares, available, 0n);
  const baseShares = before.fullyDilutedShares;
  const investmentRatio = budget.divide(valuation);
  const preMoney = timing === "pre-money";
  const preMoneyIncrease = preMoney
    ? preMoneyTopUp(baseShares, available, investmentRatio, target)
    : 0n;
  const pricingShares = baseShares + preMoneyIncrease;
  const pricePerShare = valuation.divide(ExactValue.fromInteger(pricingShares));
  const exactInvestorEntitlement = budget.divide(pricePerShare);
  const newInvestorShares = exactInvestorEntitlement.round(0, issuanceRounding);
  const topUpShares = preMoney
    ? preMoneyIncrease
    : postMoneyTopUp(before, newInvestorShares, target);
  const after = snapshot(
    existingHolderShares,
    grantedShares,
    available + topUpShares,
    newInvestorShares,
  );
  const investmentUsed = pricePerShare.multiply(
    ExactValue.fromInteger(newInvestorShares),
  );

  return {
    topUpShares,
    pricingShares,
    pricePerShare,
    exactInvestorEntitlement,
    investmentUsed,
    unspentInvestment: budget.subtract(investmentUsed),
    before,
    after,
  };
}
