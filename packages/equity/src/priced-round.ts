import { ExactValue, MAX_DECIMAL_DIGITS } from "./exact-value.ts";

interface PricedRoundInput {
  classId: string;
  pricingShares: bigint;
  baseCash: string;
  valuation: { basis: "pre-money" | "post-money"; amount: string };
  checks: readonly { holderId: string; cash: string }[];
  participation?: {
    mode: "included" | "extra";
    capitalization: bigint;
    holders: readonly { holderId: string; ownershipShares: bigint }[];
  };
  remainderHolderId?: string;
}

interface HolderDelta {
  holderId: string;
  source: "check" | "included" | "extra" | "remainder";
  shares: bigint;
  targetShares: ExactValue;
  cashPaid: ExactValue;
  unspentCash: ExactValue;
  ownershipFraction?: ExactValue;
}

const rounding = "floor";
const maxHolders = 1_000;
const shareLimit = 10n ** BigInt(MAX_DECIMAL_DIGITS);
const integer = ExactValue.fromInteger;
const zero = integer(0n);
const one = integer(1n);

function positiveShares(value: bigint): ExactValue {
  if (typeof value !== "bigint" || value <= 0n || value >= shareLimit) {
    throw new RangeError(
      "Expected a positive whole share count within the digit limit",
    );
  }
  return integer(value);
}

function positiveMoney(text: string): ExactValue {
  const money = ExactValue.fromDecimal(text);
  if (money.compare(zero) <= 0) {
    throw new RangeError("Expected a positive cash or valuation amount");
  }
  return money;
}

function validateId(id: string): void {
  if (
    typeof id !== "string" ||
    id.length > 128 ||
    !/\S/.test(id) ||
    /\p{Cc}/u.test(id)
  ) {
    throw new TypeError("Invalid round class or holder identifier");
  }
}

function allocate(
  holderId: string,
  source: HolderDelta["source"],
  targetShares: ExactValue,
  price: ExactValue,
): HolderDelta {
  const shares = targetShares.round(0, rounding);
  return {
    holderId,
    source,
    shares,
    targetShares,
    cashPaid: price.multiply(integer(shares)),
    unspentCash: price.multiply(targetShares.subtract(integer(shares))),
  };
}

/** Simulate one class of new-money shares in a single caller-selected currency. */
export function priceRound(input: PricedRoundInput) {
  validateId(input.classId);
  const pricingShares = positiveShares(input.pricingShares);
  const baseCash = positiveMoney(input.baseCash);
  const quotedValuation = positiveMoney(input.valuation.amount);
  const basis = input.valuation.basis;
  if (basis !== "pre-money" && basis !== "post-money") {
    throw new TypeError("Unknown round valuation basis");
  }
  const preMoney =
    basis === "pre-money"
      ? quotedValuation
      : quotedValuation.subtract(baseCash);
  if (preMoney.compare(zero) <= 0) {
    throw new RangeError("Post-money valuation must exceed base cash");
  }
  const price = preMoney.divide(pricingShares);
  const baseShareTarget = baseCash.divide(price).round(0, rounding);
  if (baseShareTarget === 0n) {
    throw new RangeError("Base cash cannot buy a whole share");
  }

  const { checks, participation, remainderHolderId } = input;
  const holders = participation?.holders ?? [];
  if (
    !Array.isArray(checks) ||
    !Array.isArray(holders) ||
    checks.length + holders.length + Number(remainderHolderId !== undefined) >
      maxHolders
  ) {
    throw new RangeError("Invalid round allocation lists or holder count");
  }

  const seen = new Set<string>();
  function registerHolder(id: string): void {
    validateId(id);
    if (seen.has(id)) {
      throw new RangeError("Each round buyer needs a unique holder identifier");
    }
    seen.add(id);
  }

  if (participation !== undefined) {
    if (participation.mode !== "included" && participation.mode !== "extra") {
      throw new TypeError("Unknown pro rata participation mode");
    }
    if (!Array.isArray(participation.holders) || holders.length === 0) {
      throw new RangeError(
        "Pro rata participation requires participating holders",
      );
    }
  }
  const ownershipBasis = participation
    ? positiveShares(participation.capitalization)
    : one;
  let participatingShares = zero;
  const participants = [];
  for (const { holderId, ownershipShares } of holders) {
    registerHolder(holderId);
    const shares = positiveShares(ownershipShares);
    participatingShares = participatingShares.add(shares);
    participants.push({
      holderId,
      ownershipFraction: shares.divide(ownershipBasis),
    });
  }
  const fraction = participatingShares.divide(ownershipBasis);
  if (fraction.compare(one) > 0) {
    throw new RangeError(
      "Participating holdings exceed pro rata capitalization",
    );
  }
  if (participation?.mode === "extra" && fraction.compare(one) === 0) {
    throw new RangeError(
      "Extra participation requires ownership below 100 percent",
    );
  }

  let checkCash = zero;
  let baseShares = 0n;
  const holderDeltas: HolderDelta[] = [];
  for (const { holderId, cash } of checks) {
    registerHolder(holderId);
    const target = positiveMoney(cash);
    checkCash = checkCash.add(target);
    const allocation = allocate(holderId, "check", target.divide(price), price);
    baseShares += allocation.shares;
    holderDeltas.push(allocation);
  }
  if (checkCash.compare(baseCash) > 0) {
    throw new RangeError("Cash checks exceed the base cash target");
  }

  const mode = participation?.mode;
  if (mode === "included") {
    for (const { holderId, ownershipFraction } of participants) {
      const entitlement = integer(baseShareTarget).multiply(ownershipFraction);
      const allocation = allocate(holderId, mode, entitlement, price);
      holderDeltas.push({ ...allocation, ownershipFraction });
      baseShares += allocation.shares;
    }
  }
  if (baseShares > baseShareTarget) {
    throw new RangeError(
      "Checks and included participation exceed base shares",
    );
  }
  if (remainderHolderId !== undefined) {
    registerHolder(remainderHolderId);
    const remaining = integer(baseShareTarget - baseShares);
    const allocation = allocate(
      remainderHolderId,
      "remainder",
      remaining,
      price,
    );
    holderDeltas.push(allocation);
    baseShares += allocation.shares;
  }

  let extraShares = 0n;
  let extraCashTarget = zero;
  if (mode === "extra") {
    // Total before rounding includes all extra participations in the same issuance.
    const shareBasis = integer(baseShares).divide(one.subtract(fraction));
    extraCashTarget = shareBasis.multiply(fraction).multiply(price);
    for (const { holderId, ownershipFraction } of participants) {
      const entitlement = shareBasis.multiply(ownershipFraction);
      const allocation = allocate(holderId, mode, entitlement, price);
      holderDeltas.push({ ...allocation, ownershipFraction });
      extraShares += allocation.shares;
    }
  }

  const baseCashPaid = price.multiply(integer(baseShares));
  const extraCashPaid = price.multiply(integer(extraShares));
  const cashPaid = baseCashPaid.add(extraCashPaid);
  const shares = baseShares + extraShares;
  return {
    rounding,
    price,
    preMoney,
    basePostMoney: preMoney.add(baseCash),
    realizedPostMoney: preMoney.add(cashPaid),
    cashPaid,
    unspentCash: baseCash.add(extraCashTarget).subtract(cashPaid),
    base: {
      cashTarget: baseCash,
      shareTarget: baseShareTarget,
      shares: baseShares,
      unallocatedShares: baseShareTarget - baseShares,
      cashPaid: baseCashPaid,
      unspentCash: baseCash.subtract(baseCashPaid),
    },
    extra: {
      cashTarget: extraCashTarget,
      shares: extraShares,
      cashPaid: extraCashPaid,
      unspentCash: extraCashTarget.subtract(extraCashPaid),
    },
    classDelta: { classId: input.classId, shares },
    holderDeltas: holderDeltas.sort((left, right) =>
      left.holderId < right.holderId
        ? -1
        : left.holderId > right.holderId
          ? 1
          : 0,
    ),
  };
}
