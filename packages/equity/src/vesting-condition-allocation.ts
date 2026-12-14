import { ExactValue } from "./exact-value.ts";
import type { RoundingMode } from "./exact-value.ts";

const cumulativeRounding = {
  CUMULATIVE_ROUNDING: "half-away-from-zero",
  CUMULATIVE_ROUND_DOWN: "floor",
} satisfies Record<string, RoundingMode>;

const loadedAllocations = [
  "FRONT_LOADED",
  "BACK_LOADED",
  "FRONT_LOADED_TO_SINGLE_TRANCHE",
  "BACK_LOADED_TO_SINGLE_TRANCHE",
] as const;

type CumulativeAllocation = keyof typeof cumulativeRounding;
type LoadedAllocation = (typeof loadedAllocations)[number];
export type VestingAllocation =
  CumulativeAllocation | LoadedAllocation | "FRACTIONAL";

export function isVestingAllocation(
  allocation: string | undefined,
): allocation is VestingAllocation {
  return (
    allocation === "FRACTIONAL" ||
    (allocation !== undefined &&
      (Object.hasOwn(cumulativeRounding, allocation) ||
        loadedAllocations.some((mode) => mode === allocation)))
  );
}

/** Prefix of a condition's installments, before applying cumulative rounding. */
function allocationThrough(
  allocation: VestingAllocation,
  quantity: ExactValue,
  occurrences: number,
  index: number,
): ExactValue {
  if (
    allocation === "FRACTIONAL" ||
    Object.hasOwn(cumulativeRounding, allocation)
  ) {
    return quantity.multiply(
      ExactValue.fromRatio(BigInt(index), BigInt(occurrences)),
    );
  }

  const count = BigInt(index);
  const length = BigInt(occurrences);
  const units = quantity.round(0, "exact");
  const base = units / length;
  const extra = units % length;
  let added = 0n;
  switch (allocation) {
    case "FRONT_LOADED":
      added = count < extra ? count : extra;
      break;
    case "BACK_LOADED":
      if (count > length - extra) added = count - (length - extra);
      break;
    case "FRONT_LOADED_TO_SINGLE_TRANCHE":
      if (index > 0) added = extra;
      break;
    case "BACK_LOADED_TO_SINGLE_TRANCHE":
      if (index === occurrences) added = extra;
      break;
  }
  return ExactValue.fromInteger(base * count + added);
}

export function allocateInstallments(
  allocation: VestingAllocation,
  quantity: ExactValue,
  occurrences: number,
  first: number,
  last: number,
): ExactValue {
  return allocationThrough(allocation, quantity, occurrences, last).subtract(
    allocationThrough(allocation, quantity, occurrences, first - 1),
  );
}

export function roundVestingTotal(
  allocation: VestingAllocation,
  total: ExactValue,
): ExactValue {
  if (
    allocation === "CUMULATIVE_ROUNDING" ||
    allocation === "CUMULATIVE_ROUND_DOWN"
  ) {
    return ExactValue.fromInteger(
      total.round(0, cumulativeRounding[allocation]),
    );
  }
  return total;
}
