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

function positiveShares(value: unknown): ExactValue {
  if (typeof value !== "bigint" || value <= 0n || value >= shareLimit) {
    throw new RangeError(
      "Expected a positive whole share count within the digit limit",
    );
  }
  return integer(value);
}

function positiveMoney(text: unknown): ExactValue {
  if (typeof text !== "string") {
    throw new TypeError("Expected a decimal string");
  }
  const money = ExactValue.fromDecimal(text);
  if (money.compare(zero) <= 0) {
    throw new RangeError("Expected a positive cash or valuation amount");
  }
  return money;
}

function holderOrClassId(id: unknown): string {
  if (
    typeof id !== "string" ||
    id.length > 128 ||
    !/\S/.test(id) ||
    /\p{Cc}/u.test(id)
  ) {
    throw new TypeError("Invalid round class or holder identifier");
  }
  return id;
}

function inspect<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new TypeError("Could not inspect priced round input");
  }
}

function ownDataValue(input: object, key: PropertyKey): unknown {
  const descriptor = inspect(() => Object.getOwnPropertyDescriptor(input, key));
  if (!descriptor || !Object.hasOwn(descriptor, "value")) {
    throw new TypeError("Priced round input requires own data properties");
  }
  return descriptor.value;
}

function captureRecord(
  input: unknown,
  allowed: readonly string[],
): Record<string, unknown> {
  if (typeof input !== "object" || input === null) {
    throw new TypeError("Priced round terms require plain records");
  }
  const prototype: unknown = inspect(() => Object.getPrototypeOf(input));
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Priced round terms require plain records");
  }

  const keys = inspect(() => Reflect.ownKeys(input));
  if (keys.length > allowed.length) {
    throw new TypeError("Unsupported priced round term");
  }
  const captured: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string" || !allowed.includes(key)) {
      throw new TypeError("Unsupported priced round term");
    }
    captured[key] = ownDataValue(input, key);
  }
  return captured;
}

function captureList<T>(
  input: unknown,
  limit: number,
  captureEntry: (entry: unknown) => T,
): T[] {
  if (
    !inspect(() => Array.isArray(input)) ||
    inspect(() => Object.getPrototypeOf(input)) !== Array.prototype
  ) {
    throw new RangeError("Invalid round allocation lists or holder count");
  }
  const list = input as readonly unknown[];
  const count = ownDataValue(list, "length");
  if (
    typeof count !== "number" ||
    !Number.isInteger(count) ||
    count < 0 ||
    count > limit
  ) {
    throw new RangeError("Invalid round allocation lists or holder count");
  }

  const keys = inspect(() => Reflect.ownKeys(list));
  if (keys.length !== count + 1) {
    throw new TypeError("Expected dense round allocation lists");
  }
  const present = new Set(keys);
  const entries: T[] = [];
  for (let index = 0; index < count; index++) {
    const key = String(index);
    if (!present.has(key)) {
      throw new TypeError("Expected dense round allocation lists");
    }
    entries.push(captureEntry(ownDataValue(list, key)));
  }
  return entries;
}

function captureTerms(input: PricedRoundInput) {
  const terms = captureRecord(input, [
    "classId",
    "pricingShares",
    "baseCash",
    "valuation",
    "checks",
    "participation",
    "remainderHolderId",
  ]);
  const classId = holderOrClassId(terms.classId);
  const pricingShares = positiveShares(terms.pricingShares);
  const baseCash = positiveMoney(terms.baseCash);
  const { basis, amount } = captureRecord(terms.valuation, ["basis", "amount"]);
  if (basis !== "pre-money" && basis !== "post-money") {
    throw new TypeError("Unknown round valuation basis");
  }
  const quotedValuation = positiveMoney(amount);

  const seen = new Set<string>();
  function registerHolder(value: unknown): string {
    const id = holderOrClassId(value);
    if (seen.has(id)) {
      throw new RangeError("Each round buyer needs a unique holder identifier");
    }
    seen.add(id);
    return id;
  }

  const remainderHolderId =
    terms.remainderHolderId === undefined
      ? undefined
      : registerHolder(terms.remainderHolderId);
  const buyerLimit = maxHolders - Number(remainderHolderId !== undefined);
  const checks = captureList(terms.checks, buyerLimit, (entry) => {
    const { holderId, cash } = captureRecord(entry, ["holderId", "cash"]);
    return { holderId: registerHolder(holderId), cash: positiveMoney(cash) };
  });

  let participation;
  if (terms.participation !== undefined) {
    const { mode, capitalization, holders } = captureRecord(
      terms.participation,
      ["mode", "capitalization", "holders"],
    );
    if (mode !== "included" && mode !== "extra") {
      throw new TypeError("Unknown pro rata participation mode");
    }
    const ownershipBasis = positiveShares(capitalization);
    const participants = captureList(
      holders,
      buyerLimit - checks.length,
      (entry) => {
        const { holderId, ownershipShares } = captureRecord(entry, [
          "holderId",
          "ownershipShares",
        ]);
        return {
          holderId: registerHolder(holderId),
          shares: positiveShares(ownershipShares),
        };
      },
    );
    if (participants.length === 0) {
      throw new RangeError(
        "Pro rata participation requires participating holders",
      );
    }
    participation = { mode, ownershipBasis, participants } as const;
  }

  return {
    classId,
    pricingShares,
    baseCash,
    basis,
    quotedValuation,
    checks,
    participation,
    remainderHolderId,
  };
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
  const {
    classId,
    pricingShares,
    baseCash,
    basis,
    quotedValuation,
    checks,
    participation,
    remainderHolderId,
  } = captureTerms(input);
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

  const ownershipBasis = participation?.ownershipBasis ?? one;
  let participatingShares = zero;
  const participants = [];
  for (const { holderId, shares } of participation?.participants ?? []) {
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
    checkCash = checkCash.add(cash);
    const allocation = allocate(holderId, "check", cash.divide(price), price);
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
    classDelta: { classId, shares },
    holderDeltas: holderDeltas.sort((left, right) =>
      left.holderId < right.holderId
        ? -1
        : left.holderId > right.holderId
          ? 1
          : 0,
    ),
  };
}
