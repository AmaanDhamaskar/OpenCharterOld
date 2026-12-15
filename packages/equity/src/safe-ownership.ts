import { ExactValue } from "./exact-value.ts";
import { financeWithSafes, type SafeFinancingInput } from "./safe-financing.ts";
import {
  applyScenarioOwnershipStage,
  type ScenarioOwnershipBalances,
} from "./scenario-ownership.ts";

type Financing = SafeFinancingInput["financing"];
type Participation = NonNullable<Financing["participation"]>;

export type SafeOwnershipInput = Pick<
  SafeFinancingInput,
  "instruments" | "rounding" | "tieBreak"
> & {
  readonly opening: ScenarioOwnershipBalances;
  readonly currency: string;
  readonly round: {
    readonly valuation: {
      readonly basis: "pre-money" | "post-money";
      readonly amount: string;
    };
    readonly includeSafeConversions: boolean;
    readonly poolIncreaseShares: bigint;
  };
  readonly financing: Omit<Financing, "participation"> & {
    readonly participation?: {
      readonly mode: Participation["mode"];
      readonly holderIds: readonly string[];
    };
  };
};

const invalidTerms = "Invalid or unsupported SAFE ownership terms";

function ownData<T>(value: object, key: PropertyKey): T {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !Object.hasOwn(descriptor, "value")) {
    throw new TypeError(invalidTerms);
  }
  return descriptor.value as T;
}

function captureRecord<T extends object>(
  value: T,
  fields: readonly (keyof T)[],
): T {
  if (typeof value !== "object" || value === null) {
    throw new TypeError(invalidTerms);
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(invalidTerms);
  }
  const captured = Object.create(null) as T;
  for (const key of Reflect.ownKeys(value) as (keyof T)[]) {
    if (!fields.includes(key)) throw new TypeError(invalidTerms);
    captured[key] = ownData<T[typeof key]>(value, key);
  }
  return captured;
}

function preMoneyValuation(
  supplied: SafeOwnershipInput["round"]["valuation"],
  baseCash: string,
) {
  const { basis, amount } = captureRecord(supplied, ["basis", "amount"]);
  if (basis === "pre-money") return amount;
  if (basis !== "post-money") throw new TypeError("Unknown valuation basis");

  const preMoney = ExactValue.fromDecimal(amount).subtract(
    ExactValue.fromDecimal(baseCash),
  );
  if (preMoney.numerator <= 0n) {
    throw new RangeError("Post-money valuation must exceed base cash");
  }
  const scale = Math.max(
    amount.split(".")[1]?.length ?? 0,
    baseCash.split(".")[1]?.length ?? 0,
  );
  const decimal = preMoney.format(scale, "exact");
  if (scale === 0) return decimal;
  return decimal.replace(/0+$/u, "").replace(/\.$/u, "");
}

function participationTerms(
  supplied: SafeOwnershipInput["financing"]["participation"],
  opening: ScenarioOwnershipBalances,
): Financing["participation"] {
  if (supplied === undefined) return undefined;
  const { mode, holderIds } = captureRecord(supplied, ["mode", "holderIds"]);
  if (
    !Array.isArray(holderIds) ||
    Object.getPrototypeOf(holderIds) !== Array.prototype
  ) {
    throw new TypeError(invalidTerms);
  }
  const count = ownData<number>(holderIds, "length");
  if (!Number.isInteger(count) || count <= 0 || count > 1_000) {
    throw new RangeError("Invalid SAFE ownership participant count");
  }
  if (Reflect.ownKeys(holderIds).length !== count + 1) {
    throw new TypeError(invalidTerms);
  }
  const existing = new Map(
    opening.holders.map(({ id, shares }) => [id, shares]),
  );
  return {
    mode,
    holders: Array.from({ length: count }, (_, index) => {
      const holderId = ownData<string>(holderIds, index);
      const existingOwnershipShares = existing.get(holderId) ?? 0n;
      return { holderId, existingOwnershipShares };
    }),
  };
}

function conversionDeltas(
  conversions: ReturnType<typeof financeWithSafes>["conversions"],
) {
  const holders = new Map<string, bigint>();
  const classes = new Map<string, bigint>();
  for (const { holderId, classId, wholeShares } of conversions) {
    holders.set(holderId, (holders.get(holderId) ?? 0n) + wholeShares);
    classes.set(classId, (classes.get(classId) ?? 0n) + wholeShares);
  }
  return {
    holderDeltas: Array.from(holders, ([holderId, shares]) => ({
      holderId,
      shares,
    })),
    classDeltas: Array.from(classes, ([classId, shares]) => ({
      classId,
      shares,
    })),
  };
}

function verifyClosing(
  staged: ScenarioOwnershipBalances,
  combined: ScenarioOwnershipBalances,
) {
  if (
    staged.fullyDilutedShares !== combined.fullyDilutedShares ||
    staged.availablePool.shares !== combined.availablePool.shares ||
    (["holders", "classes"] as const).some((axis) => {
      const left = staged[axis];
      const right = combined[axis];
      return (
        left.length !== right.length ||
        left.some(
          ({ id, shares }, index) =>
            id !== right[index].id || shares !== right[index].shares,
        )
      );
    })
  ) {
    throw new RangeError("SAFE ownership stages disagree with combined deltas");
  }
}

/** Reconcile SAFE conversion, a fixed pool increase and placed cash shares. */
export function simulateSafeOwnership(input: SafeOwnershipInput) {
  const terms = captureRecord(input, [
    "opening",
    "currency",
    "round",
    "instruments",
    "rounding",
    "tieBreak",
    "financing",
  ]);
  const { currency } = terms;
  if (
    typeof currency !== "string" ||
    currency.length !== 3 ||
    !/^[A-Z]{3}$/u.test(currency)
  ) {
    throw new TypeError("Expected one confirmed three-letter currency code");
  }
  const round = captureRecord(terms.round, [
    "valuation",
    "includeSafeConversions",
    "poolIncreaseShares",
  ]);
  if (typeof round.poolIncreaseShares !== "bigint") {
    throw new TypeError("The fixed pool increase requires whole bigint shares");
  }
  const { before: opening } = applyScenarioOwnershipStage(terms.opening, {
    closingFullyDilutedShares: ownData<bigint>(
      terms.opening,
      "fullyDilutedShares",
    ),
    holderDeltas: [],
    classDeltas: [],
  });
  const { holderId, classId } = opening.availablePool;
  const financing = captureRecord(terms.financing, [
    "classId",
    "baseCash",
    "checks",
    "remainderHolderId",
    "participation",
  ]);
  const { participation, ...cash } = financing;
  const result = financeWithSafes({
    existingFullyDilutedShares: opening.fullyDilutedShares.toString(),
    round: {
      preMoneyValuation: preMoneyValuation(round.valuation, cash.baseCash),
      includeSafeConversions: round.includeSafeConversions,
      poolIncreaseShares: round.poolIncreaseShares.toString(),
    },
    instruments: terms.instruments,
    rounding: terms.rounding,
    tieBreak: terms.tieBreak,
    poolDestination: { holderId, classId },
    financing: {
      ...cash,
      participation: participationTerms(participation, opening),
    },
  });

  const allocations = result.financing;
  if (
    allocations.classDelta.classId === classId ||
    allocations.holderDeltas.some((row) => row.holderId === holderId) ||
    result.conversions.some(
      (row) => row.holderId === holderId || row.classId === classId,
    )
  ) {
    throw new RangeError("Issuance destinations conflict with pool identities");
  }
  const conversion = applyScenarioOwnershipStage(opening, {
    ...conversionDeltas(result.conversions),
    closingFullyDilutedShares: result.conversionCapitalizationShares,
  });
  const shares = round.poolIncreaseShares;
  const pool = applyScenarioOwnershipStage(conversion.after, {
    holderDeltas: [{ holderId, shares }],
    classDeltas: [{ classId, shares }],
    poolIncrease: { holderId, classId, shares },
    closingFullyDilutedShares: result.conversionCapitalizationShares + shares,
  });
  const cashIssuance = applyScenarioOwnershipStage(pool.after, {
    holderDeltas: allocations.holderDeltas,
    classDeltas: [allocations.classDelta],
    closingFullyDilutedShares: result.closingFullyDilutedShares,
  });
  const ownership = applyScenarioOwnershipStage(opening, result);
  verifyClosing(cashIssuance.after, ownership.after);
  return {
    currency,
    financing: result,
    stages: { conversion, pool, cash: cashIssuance },
    ownership,
  };
}
