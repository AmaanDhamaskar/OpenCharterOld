import { ExactValue, MAX_DECIMAL_DIGITS, MAX_SCALE } from "./exact-value.ts";
import { calculatePoolTopUp } from "./pool-top-up.ts";
import { priceRound } from "./priced-round.ts";
import {
  applyScenarioOwnershipStage,
  type ScenarioOwnershipBalances,
  type ScenarioOwnershipStage,
} from "./scenario-ownership.ts";

type RoundInput = Parameters<typeof priceRound>[0];
type ParticipationMode = NonNullable<RoundInput["participation"]>["mode"];
type PoolTerms = {
  readonly timing: "pre-money" | "post-money";
} & (
  | { readonly kind: "fixed"; readonly increaseShares: bigint }
  | { readonly kind: "target"; readonly targetAvailableFraction: string }
);

export type PoolFinancingInput = {
  readonly opening: ScenarioOwnershipBalances;
  readonly currency: string;
  readonly grantedShares: bigint;
  readonly pool: PoolTerms;
  readonly round: Pick<
    RoundInput,
    "classId" | "baseCash" | "valuation" | "checks" | "remainderHolderId"
  > & {
    readonly participation?: {
      readonly mode: ParticipationMode;
      readonly holderIds: readonly string[];
    };
  };
};

const invalidTerms = "Invalid or unsupported pool financing terms";
const shareLimit = 10n ** BigInt(MAX_DECIMAL_DIGITS);

function data(source: object, key: PropertyKey): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  if (!descriptor || !Object.hasOwn(descriptor, "value")) {
    throw new TypeError(invalidTerms);
  }
  return descriptor.value;
}

function capture<T extends object>(source: T, allowed: readonly string[]): T {
  if (typeof source !== "object" || source === null) {
    throw new TypeError(invalidTerms);
  }
  const prototype: unknown = Object.getPrototypeOf(source);
  if (prototype !== null && prototype !== Object.prototype) {
    throw new TypeError(invalidTerms);
  }
  const keys = Reflect.ownKeys(source);
  if (keys.length > allowed.length) {
    throw new TypeError(invalidTerms);
  }
  const captured: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string" || !allowed.includes(key)) {
      throw new TypeError(invalidTerms);
    }
    captured[key] = data(source, key);
  }
  return captured as T;
}

function captureParticipants(
  source: readonly string[],
  opening: ScenarioOwnershipBalances,
) {
  if (
    !Array.isArray(source) ||
    Object.getPrototypeOf(source) !== Array.prototype
  ) {
    throw new TypeError(invalidTerms);
  }
  const count = data(source, "length");
  if (
    typeof count !== "number" ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 1_000
  ) {
    throw new RangeError("Invalid pool financing participant count");
  }
  if (Reflect.ownKeys(source).length !== count + 1) {
    throw new TypeError(invalidTerms);
  }
  const balances = new Map(
    opening.holders.map(({ id, shares }) => [id, shares]),
  );
  return Array.from({ length: count }, (_, index) => {
    const holderId = data(source, String(index));
    if (typeof holderId !== "string") throw new TypeError(invalidTerms);
    const shares = balances.get(holderId);
    if (shares === undefined || shares <= 0n) {
      throw new RangeError("Participants need positive opening holder shares");
    }
    return { holderId, ownershipShares: shares };
  });
}

function fixedIncrease(shares: bigint) {
  if (typeof shares !== "bigint" || shares < 0n || shares >= shareLimit) {
    throw new RangeError("Pool increase must be a supported whole share count");
  }
  return shares;
}

function preMoneyDecimal(valuation: RoundInput["valuation"], baseCash: string) {
  if (valuation.basis === "pre-money") return valuation.amount;
  if (valuation.basis !== "post-money") throw new TypeError(invalidTerms);
  return ExactValue.fromDecimal(valuation.amount)
    .subtract(ExactValue.fromDecimal(baseCash))
    .format(MAX_SCALE, "exact")
    .replace(/\.?0+$/u, "");
}

/** Simulate a priced round with an explicitly timed pool increase. */
export function financeWithPool(input: PoolFinancingInput) {
  const terms = capture(input, [
    "opening",
    "currency",
    "grantedShares",
    "pool",
    "round",
  ]);
  const { currency, grantedShares } = terms;
  if (
    typeof currency !== "string" ||
    currency.length !== 3 ||
    !/^[A-Z]{3}$/u.test(currency)
  ) {
    throw new TypeError("Expected a three-letter scenario currency code");
  }
  const pool = capture(terms.pool, [
    "kind",
    "timing",
    "increaseShares",
    "targetAvailableFraction",
  ]);
  const { timing } = pool;
  if (timing !== "pre-money" && timing !== "post-money") {
    throw new TypeError("Expected explicit pool financing timing");
  }
  const isTarget = pool.kind === "target";
  const conflictingTerms = isTarget
    ? Object.hasOwn(pool, "increaseShares")
    : pool.kind !== "fixed" || Object.hasOwn(pool, "targetAvailableFraction");
  if (conflictingTerms) {
    throw new TypeError(invalidTerms);
  }

  const round = capture(terms.round, [
    "classId",
    "baseCash",
    "valuation",
    "checks",
    "remainderHolderId",
    "participation",
  ]);
  const valuation = capture(round.valuation, ["basis", "amount"]);
  const participation =
    round.participation === undefined
      ? undefined
      : capture(round.participation, ["mode", "holderIds"]);
  if (isTarget && participation?.mode === "extra") {
    throw new RangeError("A pool target cannot include extra participation");
  }

  // Reconcile a no-change stage to capture the confirmed opening balances once.
  const balances = capture(terms.opening, [
    "fullyDilutedShares",
    "availablePool",
    "holders",
    "classes",
  ]);
  const opening = applyScenarioOwnershipStage(balances, {
    closingFullyDilutedShares: balances.fullyDilutedShares,
    holderDeltas: [],
    classDeltas: [],
  }).before;
  const { fullyDilutedShares: openingTotal, availablePool: reserve } = opening;
  const poolClass = opening.classes.find(({ id }) => id === reserve.classId);
  if (
    typeof grantedShares !== "bigint" ||
    grantedShares < 0n ||
    grantedShares > (poolClass?.shares ?? 0n) - reserve.shares
  ) {
    throw new RangeError("Granted shares must fit the confirmed pool class");
  }
  let target;
  let increase;
  if (pool.kind === "target") {
    target = calculatePoolTopUp({
      timing,
      existingHolderShares: openingTotal - reserve.shares - grantedShares,
      reservedShares: reserve.shares + grantedShares,
      grantedShares,
      preMoneyValuation: preMoneyDecimal(valuation, round.baseCash),
      investmentBudget: round.baseCash,
      targetAvailableFraction: pool.targetAvailableFraction,
      issuanceRounding: "floor",
    });
    increase = target.topUpShares;
  } else {
    increase = fixedIncrease(pool.increaseShares);
  }
  const pricingShares = openingTotal + (timing === "pre-money" ? increase : 0n);
  const financing = priceRound({
    ...round,
    valuation,
    pricingShares,
    participation: participation && {
      mode: participation.mode,
      capitalization: openingTotal,
      holders: captureParticipants(participation.holderIds, opening),
    },
  });
  if (
    target &&
    (target.pricePerShare.compare(financing.price) !== 0 ||
      target.after.newInvestorShares !== financing.classDelta.shares)
  ) {
    throw new RangeError("Placed shares differ from the pool target basis");
  }
  const reserveIsBuyer = financing.holderDeltas.some(
    ({ holderId }) => holderId === reserve.holderId,
  );
  if (reserveIsBuyer) {
    throw new RangeError("The available reserve cannot buy round shares");
  }

  const poolIncrease =
    increase === 0n ? undefined : { ...reserve, shares: increase };
  const holderDeltas = financing.holderDeltas
    .filter(({ shares }) => shares > 0n)
    .map(({ holderId, shares }) => ({ holderId, shares }));
  const classTotals = new Map<string, bigint>();
  if (financing.classDelta.shares > 0n) {
    classTotals.set(financing.classDelta.classId, financing.classDelta.shares);
  }
  if (poolIncrease) {
    holderDeltas.push({ holderId: poolIncrease.holderId, shares: increase });
    const previous = classTotals.get(reserve.classId) ?? 0n;
    classTotals.set(reserve.classId, previous + increase);
  }
  const closingTotal = openingTotal + increase + financing.classDelta.shares;
  const classDeltas = [...classTotals].map(([classId, shares]) => ({
    classId,
    shares,
  }));
  const stage: ScenarioOwnershipStage = {
    closingFullyDilutedShares: closingTotal,
    holderDeltas,
    classDeltas,
    poolIncrease,
  };
  const ownership = applyScenarioOwnershipStage(opening, stage);
  return {
    assumptions: {
      currency,
      pool: { ...pool },
      valuationBasis: valuation.basis,
      participationMode: participation?.mode,
      participationBasisShares: participation && openingTotal,
      pricingShares,
    },
    pool: {
      increaseShares: increase,
      grantedShares,
      reservedShares: ownership.after.availablePool.shares + grantedShares,
      availableFraction: ExactValue.fromRatio(
        ownership.after.availablePool.shares,
        ownership.after.fullyDilutedShares,
      ),
    },
    financing,
    stage,
    ownership,
  };
}
