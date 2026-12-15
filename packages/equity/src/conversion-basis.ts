import { ExactValue } from "./exact-value.ts";
import { compareText } from "./ocf/replay-order.ts";
import type { OcfObjectId } from "./ocf/relationship-types.ts";
import type { replayStock } from "./stock-replay.ts";

type StockReplay = Extract<
  ReturnType<typeof replayStock>,
  { ok: true }
>["value"];
type ClassHistory = StockReplay["history"];
type StockClass = NonNullable<ReturnType<ClassHistory["stockClassAt"]>>;
type Conversion = ReturnType<ClassHistory["conversionAt"]>;

type BasisTerms =
  | {
      readonly kind: "known";
      readonly basisClassId: OcfObjectId;
      readonly mechanism:
        Extract<Conversion, { kind: "resolved" }>["mechanism"] | undefined;
    }
  | {
      readonly kind: "unavailable";
      readonly reason:
        | Exclude<Conversion, { kind: "resolved" }>["kind"]
        | "ambiguous-target"
        | "target-unspecified"
        | "target-not-common";
      readonly targetClassId?: string;
    };

type ReportingQuantity = Readonly<{
  stockClassId: string;
  shares: bigint;
}> &
  (
    | (Extract<BasisTerms, { kind: "known" }> & {
        readonly equivalent: ExactValue;
        readonly roundedShares: bigint;
      })
    | Extract<BasisTerms, { kind: "unavailable" }>
    | {
        readonly kind: "unavailable";
        readonly reason: "invalid-quantity" | "numeric-limit";
      }
  );

type TotalProblem =
  "unresolved-quantities" | "incompatible-bases" | "numeric-limit";
type ReportingTotal =
  | { readonly kind: "empty" }
  | {
      readonly kind: "complete";
      readonly basisClassId: OcfObjectId;
      readonly equivalent: ExactValue;
    }
  | {
      readonly kind: "unavailable";
      readonly problems: readonly TotalProblem[];
      readonly basisClassIds: readonly OcfObjectId[];
      readonly unresolvedQuantityCount: number;
    };

function resolveBasis(history: ClassHistory, source: StockClass): BasisTerms {
  const { id } = source.source;
  if (source.source.class_type === "COMMON")
    return { kind: "known", basisClassId: id, mechanism: undefined };

  let targetClassId: string | undefined;
  for (const right of source.initialConversionRights) {
    if (right.targetClassId === undefined) continue;
    if (targetClassId !== undefined && targetClassId !== right.targetClassId)
      return { kind: "unavailable", reason: "ambiguous-target" };
    targetClassId = right.targetClassId;
  }
  if (targetClassId === undefined) {
    return {
      kind: "unavailable",
      reason: source.initialConversionRights.length
        ? "target-unspecified"
        : "no-explicit-right",
    };
  }

  const conversion = history.conversionAt(id, targetClassId);
  if (conversion.kind !== "resolved")
    return { kind: "unavailable", reason: conversion.kind, targetClassId };

  const target = history.stockClassAt(targetClassId)!.source;
  if (target.class_type !== "COMMON")
    return { kind: "unavailable", reason: "target-not-common", targetClassId };
  return {
    kind: "known",
    basisClassId: target.id,
    mechanism: conversion.mechanism,
  };
}

const sumDenominatorLimit = 10n ** 4096n;

function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  while (right !== 0n) {
    const remainder = left % right;
    left = right;
    right = remainder;
  }
  return left < 0n ? -left : left;
}

function sumKnownEquivalents(quantities: readonly ReportingQuantity[]) {
  const numeratorsByDenominator = new Map<bigint, bigint>();
  for (const quantity of quantities) {
    if (quantity.kind !== "known") continue;
    const { numerator, denominator } = quantity.equivalent;
    numeratorsByDenominator.set(
      denominator,
      (numeratorsByDenominator.get(denominator) ?? 0n) + numerator,
    );
  }

  let sumNumerator = 0n;
  let sumDenominator = 1n;
  for (const [denominator, numerator] of numeratorsByDenominator) {
    const groupDivisor = greatestCommonDivisor(denominator, numerator);
    const groupNumerator = numerator / groupDivisor;
    const groupDenominator = denominator / groupDivisor;

    // Keep the least common denominator of the reduced groups. It can only
    // grow, so crossing the work limit is independent of group order.
    const divisor = greatestCommonDivisor(sumDenominator, groupDenominator);
    const scale = groupDenominator / divisor;
    const nextDenominator = sumDenominator * scale;
    if (nextDenominator >= sumDenominatorLimit) {
      throw new RangeError("Conversion basis sum exceeds the work bound");
    }

    sumNumerator =
      sumNumerator * scale +
      groupNumerator * (nextDenominator / groupDenominator);
    sumDenominator = nextDenominator;
  }

  // The ExactValue factory checks component sizes before reduction.
  const divisor = greatestCommonDivisor(sumDenominator, sumNumerator);
  return ExactValue.fromRatio(sumNumerator / divisor, sumDenominator / divisor);
}

/** Combine normalized quantities only when they all have the same unit. */
export function summarizeConversionBasis(
  quantities: readonly ReportingQuantity[],
): ReportingTotal {
  if (quantities.length === 0) return Object.freeze({ kind: "empty" });
  const classes = new Set<OcfObjectId>();
  let unresolvedQuantityCount = 0;
  for (const quantity of quantities) {
    if (quantity.kind === "known") classes.add(quantity.basisClassId);
    else unresolvedQuantityCount++;
  }

  const problems: TotalProblem[] = [];
  if (unresolvedQuantityCount) problems.push("unresolved-quantities");
  if (classes.size > 1) problems.push("incompatible-bases");
  if (!problems.length) {
    try {
      return Object.freeze({
        kind: "complete",
        basisClassId: classes.values().next().value!,
        equivalent: sumKnownEquivalents(quantities),
      });
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      problems.push("numeric-limit");
    }
  }
  return Object.freeze({
    kind: "unavailable",
    problems: Object.freeze(problems),
    basisClassIds: Object.freeze([...classes].sort(compareText)),
    unresolvedQuantityCount,
  });
}

/** Normalize stock positions and known instrument share quantities at the replay cutoff. */
export function buildConversionBasis(stock: StockReplay) {
  const { history } = stock;
  const termsByClass = new Map<string, BasisTerms>();

  function quantityForClass(
    stockClassId: string,
    shares: bigint,
  ): ReportingQuantity {
    const original = { stockClassId, shares };
    if (typeof shares !== "bigint" || shares < 0n)
      return Object.freeze({
        ...original,
        kind: "unavailable",
        reason: "invalid-quantity",
      });

    let terms = termsByClass.get(stockClassId);
    if (!terms) {
      const source = history.stockClassAt(stockClassId);
      if (!source)
        return Object.freeze({
          ...original,
          kind: "unavailable",
          reason: "source-unavailable",
        });
      terms = resolveBasis(history, source);
      termsByClass.set(stockClassId, terms);
    }
    if (terms.kind === "unavailable")
      return Object.freeze({ ...original, ...terms });

    try {
      const quantity = ExactValue.fromInteger(shares);
      const { mechanism } = terms;
      const equivalent = mechanism
        ? quantity.multiply(mechanism.ratio)
        : quantity;
      return Object.freeze({
        ...original,
        ...terms,
        equivalent,
        roundedShares: mechanism
          ? equivalent.round(0, mechanism.rounding)
          : shares,
      });
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return Object.freeze({
        ...original,
        kind: "unavailable",
        reason: "numeric-limit",
      });
    }
  }

  const positions = stock.positions.map((position) =>
    Object.freeze({
      position,
      quantity: quantityForClass(position.stockClassId, position.quantity),
    }),
  );
  return Object.freeze({
    asOf: history.asOf,
    positions: Object.freeze(positions),
    total: summarizeConversionBasis(positions.map(({ quantity }) => quantity)),
    quantityForClass,
  });
}
