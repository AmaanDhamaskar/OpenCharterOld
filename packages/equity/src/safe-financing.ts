import { ExactValue } from "./exact-value.ts";
import { priceRound } from "./priced-round.ts";
import { convertSafes, type SafeConversionInput } from "./safe-conversion.ts";

type RoundInput = Parameters<typeof priceRound>[0];
type Destination = { readonly holderId: string; readonly classId: string };

export type SafeFinancingInput = Omit<SafeConversionInput, "instruments"> & {
  readonly instruments: readonly {
    readonly safe: SafeConversionInput["instruments"][number];
    readonly holderId: string;
    readonly capClassId?: string;
    readonly discountClassId?: string;
  }[];
  readonly poolDestination?: Destination;
  readonly financing: Pick<
    RoundInput,
    "classId" | "baseCash" | "checks" | "remainderHolderId"
  > & {
    readonly participation?: {
      readonly mode: NonNullable<RoundInput["participation"]>["mode"];
      readonly holders: readonly {
        readonly holderId: string;
        readonly existingOwnershipShares: bigint;
      }[];
    };
  };
};

const invalidTerms = "Invalid or unsupported SAFE financing terms";

function inspect<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new TypeError(invalidTerms);
  }
}

function ownData<T>(source: object, key: PropertyKey): T {
  const descriptor = inspect(() =>
    Object.getOwnPropertyDescriptor(source, key),
  );
  if (!descriptor || !Object.hasOwn(descriptor, "value")) {
    throw new TypeError(invalidTerms);
  }
  return descriptor.value as T;
}

function record<T extends object>(
  source: T,
  required: readonly (keyof T)[],
  optional: readonly (keyof T)[] = [],
): T {
  if (typeof source !== "object" || source === null) {
    throw new TypeError(invalidTerms);
  }
  const prototype: unknown = inspect(() => Object.getPrototypeOf(source));
  const keys = inspect(() => Reflect.ownKeys(source));
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.some(
      (key) =>
        !required.includes(key as keyof T) &&
        !optional.includes(key as keyof T),
    ) ||
    required.some((key) => !keys.includes(key as string))
  ) {
    throw new TypeError(invalidTerms);
  }
  const captured = Object.create(null) as T;
  for (const key of keys as (keyof T)[]) {
    captured[key] = ownData<T[typeof key]>(source, key);
  }
  return captured;
}

function list<T, U>(
  source: readonly T[],
  limit: number,
  capture: (entry: T) => U,
): U[] {
  if (
    !inspect(() => Array.isArray(source)) ||
    inspect(() => Object.getPrototypeOf(source)) !== Array.prototype
  ) {
    throw new TypeError(invalidTerms);
  }
  const count = ownData<number>(source, "length");
  if (!Number.isInteger(count) || count < 0 || count > limit) {
    throw new RangeError("SAFE financing list exceeds its size limit");
  }
  const keys = new Set(inspect(() => Reflect.ownKeys(source)));
  if (keys.size !== count + 1 || !keys.has("length")) {
    throw new TypeError(invalidTerms);
  }
  return Array.from({ length: count }, (_, index) => {
    const key = String(index);
    if (!keys.has(key)) {
      throw new TypeError(invalidTerms);
    }
    return capture(ownData<T>(source, key));
  });
}

function identifier(id: string): string {
  if (
    typeof id !== "string" ||
    id.length > 128 ||
    !/\S/.test(id) ||
    /\p{Cc}/u.test(id)
  ) {
    throw new TypeError("Invalid SAFE financing identifier");
  }
  return id;
}

function captureSafe(supplied: SafeConversionInput["instruments"][number]) {
  const safe = record(supplied, ["id", "purchaseAmount", "terms", "mfn"]);
  function terms(value: typeof safe.terms): typeof safe.terms {
    const { cap, discountRate } = record(value, ["cap", "discountRate"]);
    return {
      cap:
        cap === null
          ? null
          : record(cap, ["valuation", "basis", "poolIncreaseIncludedShares"]),
      discountRate,
    };
  }
  let mfn = safe.mfn;
  if (mfn !== null) {
    const election = record(mfn, ["decision"], ["terms"]);
    if (election.decision === "adopt") {
      mfn = { decision: "adopt", terms: terms(election.terms) };
    } else if (
      election.decision !== "decline" ||
      Object.hasOwn(election, "terms")
    ) {
      throw new TypeError(invalidTerms);
    } else {
      mfn = election;
    }
  }
  return { ...safe, id: identifier(safe.id), terms: terms(safe.terms), mfn };
}

function captureTerms(input: SafeFinancingInput) {
  const terms = record(
    input,
    [
      "existingFullyDilutedShares",
      "round",
      "instruments",
      "rounding",
      "tieBreak",
      "financing",
    ],
    ["poolDestination"],
  );
  const round = record(terms.round, [
    "preMoneyValuation",
    "poolIncreaseShares",
    "includeSafeConversions",
  ]);
  const instruments = list(terms.instruments, 64, (entry) => {
    const { safe, holderId, capClassId, discountClassId } = record(
      entry,
      ["safe", "holderId"],
      ["capClassId", "discountClassId"],
    );
    return {
      safe: captureSafe(safe),
      holderId: identifier(holderId),
      capClassId: capClassId === undefined ? undefined : identifier(capClassId),
      discountClassId:
        discountClassId === undefined ? undefined : identifier(discountClassId),
    };
  });
  const poolDestination =
    terms.poolDestination === undefined
      ? undefined
      : record(terms.poolDestination, ["holderId", "classId"]);
  if (poolDestination) {
    identifier(poolDestination.holderId);
    identifier(poolDestination.classId);
  }

  const financing = record(
    terms.financing,
    ["classId", "baseCash", "checks"],
    ["participation", "remainderHolderId"],
  );
  const checks = list(financing.checks, 1_000, (check) =>
    record(check, ["holderId", "cash"]),
  );
  const participation =
    financing.participation === undefined
      ? undefined
      : record(financing.participation, ["mode", "holders"]);
  const holders =
    participation &&
    list(
      participation.holders,
      1_000 - checks.length - Number(financing.remainderHolderId !== undefined),
      (holder) => record(holder, ["holderId", "existingOwnershipShares"]),
    );
  return {
    ...terms,
    round,
    instruments,
    poolDestination,
    financing: {
      ...financing,
      checks,
      participation: participation &&
        holders && { mode: participation.mode, holders },
    },
  };
}

function addShares(totals: Map<string, bigint>, id: string, shares: bigint) {
  totals.set(id, (totals.get(id) ?? 0n) + shares);
}

function sortedDeltas(totals: Map<string, bigint>) {
  return [...totals].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

/** Compose one fixed-pool SAFE financing in a single caller-confirmed currency. */
export function financeWithSafes(input: SafeFinancingInput) {
  const {
    existingFullyDilutedShares,
    round,
    rounding,
    tieBreak,
    instruments,
    poolDestination,
    financing,
  } = captureTerms(input);
  const converted = convertSafes({
    existingFullyDilutedShares,
    round,
    rounding,
    tieBreak,
    instruments: instruments.map(({ safe }) => safe),
  });
  const existingShares = ExactValue.fromDecimal(
    existingFullyDilutedShares,
  ).numerator;
  const poolShares = ExactValue.fromDecimal(round.poolIncreaseShares).numerator;
  if (poolShares > 0n && !poolDestination) {
    throw new RangeError(
      "A pool increase requires a holder and class destination",
    );
  }
  const poolIncrease = poolDestination && {
    ...poolDestination,
    shares: poolShares,
  };

  const destinations = new Map(
    instruments.map((entry) => [entry.safe.id, entry]),
  );
  const convertedByHolder = new Map<string, bigint>();
  const classTotals = new Map<string, bigint>();
  const conversions = converted.conversions.map((conversion) => {
    const { holderId, capClassId, discountClassId } = destinations.get(
      conversion.id,
    )!;
    const classId = {
      cap: capClassId,
      discount: discountClassId,
      round: financing.classId,
    }[conversion.reason];
    if (classId === undefined) {
      throw new RangeError(
        "The selected SAFE conversion requires a class destination",
      );
    }
    addShares(convertedByHolder, holderId, conversion.wholeShares);
    addShares(classTotals, classId, conversion.wholeShares);
    return { ...conversion, holderId, classId };
  });

  const { participation, ...cashTerms } = financing;
  let participatingExistingShares = 0n;
  const holders = participation?.holders.map(
    ({ holderId, existingOwnershipShares }) => {
      if (
        typeof existingOwnershipShares !== "bigint" ||
        existingOwnershipShares < 0n
      ) {
        throw new RangeError(
          "Existing participation requires nonnegative whole shares",
        );
      }
      if (
        existingOwnershipShares >
        existingShares - participatingExistingShares
      ) {
        throw new RangeError(
          "Participating existing holdings exceed existing capitalization",
        );
      }
      participatingExistingShares += existingOwnershipShares;
      return {
        holderId,
        ownershipShares:
          existingOwnershipShares + (convertedByHolder.get(holderId) ?? 0n),
      };
    },
  );
  const priced = priceRound({
    ...cashTerms,
    valuation: { basis: "pre-money", amount: round.preMoneyValuation },
    pricingShares: converted.roundCapitalizationShares,
    participation: participation &&
      holders && {
        mode: participation.mode,
        capitalization: converted.conversionCapitalizationShares,
        holders,
      },
  });
  if (priced.price.compare(converted.roundPrice) !== 0) {
    throw new RangeError("SAFE and cash financing prices differ");
  }

  const holderTotals = new Map(convertedByHolder);
  for (const { holderId, shares } of priced.holderDeltas) {
    addShares(holderTotals, holderId, shares);
  }
  addShares(classTotals, priced.classDelta.classId, priced.classDelta.shares);
  if (poolIncrease) {
    addShares(holderTotals, poolIncrease.holderId, poolIncrease.shares);
    addShares(classTotals, poolIncrease.classId, poolIncrease.shares);
  }
  return {
    ...converted,
    conversions,
    poolIncrease,
    financing: {
      ...priced,
      unissuedFractionalBaseShares: priced.base.cashTarget
        .divide(priced.price)
        .subtract(ExactValue.fromInteger(priced.base.shareTarget)),
      unissuedFractionalExtraShares: priced.extra.unspentCash.divide(
        priced.price,
      ),
    },
    closingFullyDilutedShares:
      converted.conversionCapitalizationShares +
      poolShares +
      priced.classDelta.shares,
    holderDeltas: sortedDeltas(holderTotals).map(([holderId, shares]) => ({
      holderId,
      shares,
    })),
    classDeltas: sortedDeltas(classTotals).map(([classId, shares]) => ({
      classId,
      shares,
    })),
  };
}
