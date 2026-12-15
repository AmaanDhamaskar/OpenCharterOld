import { ExactValue } from "./exact-value.ts";
import type { buildOcfIndex } from "./ocf/reference-index.ts";
import { compareText } from "./ocf/replay-order.ts";
import { recordList, textField } from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";
import { resolveVestingConditions } from "./vesting-conditions.ts";
import type {
  UnresolvedVestingCondition,
  VestingConditionTranche,
} from "./vesting-conditions.ts";
import { resolveVestingStatements } from "./vesting-statements.ts";
import type {
  UnresolvedVestingStatement,
  VestingStatementResolution,
  VestingStatementTranche,
} from "./vesting-statements.ts";

import { resolveVestingTermination } from "./vesting-termination.ts";
import type { VestingTermination } from "./vesting-termination.ts";

export type { VestingTermination } from "./vesting-termination.ts";

type Snapshot = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];

const zero = ExactValue.fromInteger(0n);
const MAX_ROWS = 10_000;
const MAX_PRIOR_SCHEDULES = 8;

const messages = {
  missing_security: "The security was not issued by the cutoff.",
  unsupported_security:
    "Vesting replay supports stock and equity compensation.",
  invalid_quantity:
    "A quantity is outside the grant's supported precision or range.",
  invalid_termination: "Termination evidence is invalid for this security.",
  invalid_acceleration:
    "Accelerated vesting requires a positive amount on or before termination.",
  over_acceleration:
    "The acceleration exceeds the remaining dated tranches after its date.",
  changed_acceleration_basis:
    "Later vesting evidence removes shares used by an earlier acceleration.",
  overallocated: "Materialized vesting exceeds the issued quantity.",
  materialization_mismatch:
    "Materialized vesting disagrees with the template tranches.",
  unsupported_pending_materialization:
    "Pending materialized rows require a known schedule grid and a single unresolved event.",
  calculation_limit: "Vesting replay exceeds the supported calculation bounds.",
} as const;

type ReplayCode = keyof typeof messages;

class ReplayError extends Error {
  readonly code: ReplayCode;
  readonly sourceId?: string;

  constructor(code: ReplayCode, sourceId?: string) {
    super(messages[code]);
    this.code = code;
    this.sourceId = sourceId;
  }
}

type ScheduleSource =
  | ({
      readonly kind: "condition";
    } & Omit<VestingConditionTranche, "date" | "quantity">)
  | ({
      readonly kind: "statement";
    } & Omit<VestingStatementTranche, "date" | "quantity">)
  | { readonly kind: "materialized"; readonly row: number }
  | { readonly kind: "issuance" };

interface DatedTranche {
  readonly date: string;
  readonly quantity: ExactValue;
  readonly source: ScheduleSource;
}

interface AccelerationTranche {
  readonly date: string;
  readonly quantity: ExactValue;
  readonly source: {
    readonly kind: "acceleration";
    readonly transactionId: string;
    readonly allocations: readonly DatedTranche[];
  };
}

type AccelerationAmounts = ReadonlyMap<string, ExactValue | null>;

interface Options {
  readonly shareScale?: number;
  readonly termination?: VestingTermination;
  // T89 supplies exact issuance units by transaction ID for direct stock.
  // A null entry means the acceleration's certificate was already retired.
  readonly stockAccelerationAmounts?: AccelerationAmounts;
}

type Materialization = "absent" | "authoritative" | "matched" | "pending";

interface VestingSchedule {
  readonly tranches: readonly DatedTranche[];
  readonly unresolved: readonly (
    UnresolvedVestingCondition | UnresolvedVestingStatement
  )[];
  readonly unallocatedQuantity: ExactValue;
  readonly materialization: Materialization;
  readonly precision: bigint | undefined;
}

export interface VestingReplay {
  readonly securityId: string;
  readonly issuanceId: string;
  readonly issuanceDate: string;
  readonly termsId: string | undefined;
  readonly asOf: string;
  readonly grantQuantity: ExactValue;
  readonly vestedQuantity: ExactValue;
  readonly unvestedQuantity: ExactValue;
  readonly stoppedQuantity: ExactValue;
  readonly termination: VestingTermination | undefined;
  readonly tranches: readonly (DatedTranche | AccelerationTranche)[];
  readonly unresolved: VestingSchedule["unresolved"];
  readonly unallocatedQuantity: ExactValue;
  readonly materialization: Materialization;
}

type ScheduleFailure = Extract<
  ReturnType<typeof resolveVestingConditions | typeof resolveVestingStatements>,
  { ok: false }
>;
type ReplayFailure = {
  ok: false;
  code: ReplayCode | ScheduleFailure["code"];
  message: string;
  sourceId?: string;
};

function fitsPrecision(value: ExactValue, precision: bigint | undefined) {
  return precision === undefined || precision % value.denominator === 0n;
}

function positiveQuantity(
  value: ExactValue,
  precision: bigint | undefined,
  sourceId: string,
) {
  if (value.compare(zero) <= 0 || !fitsPrecision(value, precision))
    throw new ReplayError("invalid_quantity", sourceId);
  return value;
}

function total(tranches: readonly { readonly quantity: ExactValue }[]) {
  return tranches.reduce((sum, { quantity }) => sum.add(quantity), zero);
}

function byDate(left: { date: string }, right: { date: string }) {
  return compareText(left.date, right.date);
}

function dateTotals(
  tranches: readonly { date: string; quantity: ExactValue }[],
) {
  const dates = new Map<string, ExactValue>();
  for (const { date, quantity } of tranches) {
    if (quantity.compare(zero) > 0)
      dates.set(date, (dates.get(date) ?? zero).add(quantity));
  }
  return dates;
}

function checkMaterialization(
  issued: OcfIssuance,
  materialized: readonly DatedTranche[],
  { tranches, pendingDateBounds }: VestingStatementResolution,
): Materialization {
  const actual = dateTotals(materialized);
  const expected = dateTotals(tranches);
  for (const [date, quantity] of expected) {
    if ((actual.get(date) ?? zero).compare(quantity) < 0)
      throw new ReplayError("materialization_mismatch", issued.id);
  }

  const excess = new Map<string, ExactValue>();
  for (const [date, quantity] of actual) {
    const extra = quantity.subtract(expected.get(date) ?? zero);
    if (extra.compare(zero) > 0) excess.set(date, extra);
  }
  if (excess.size === 0)
    return pendingDateBounds.length === 0 ? "matched" : "pending";
  if (pendingDateBounds.length === 0)
    throw new ReplayError("materialization_mismatch", issued.id);

  const eventId = pendingDateBounds[0].eventId;
  if (
    pendingDateBounds.some(
      (bound) => bound.reason !== "missing_event" || bound.eventId !== eventId,
    )
  )
    throw new ReplayError("unsupported_pending_materialization", issued.id);

  // Materialized dates were sorted before aggregation. The event must fire
  // by the first excess date. Firing then maximizes its shares on that date
  // and leaves every later installment on its nominal date.
  const firingDate = excess.keys().next().value!;
  if (firingDate < issued.date)
    throw new ReplayError("materialization_mismatch", issued.id);
  const available = dateTotals(
    pendingDateBounds.map(({ nominalDate, quantity }) => ({
      date: nominalDate && nominalDate > firingDate ? nominalDate : firingDate,
      quantity,
    })),
  );
  for (const [date, quantity] of excess) {
    if ((available.get(date) ?? zero).compare(quantity) < 0)
      throw new ReplayError("materialization_mismatch", issued.id);
  }
  return "pending";
}

/** Legacy terms govern only when the issuance has no rows or template. */
export function legacyVestingTerms(snapshot: Snapshot, issuance: OcfIssuance) {
  const termsId = textField(issuance, "vesting_terms_id");
  if (
    termsId !== undefined &&
    textField(issuance, "vesting_template_id") === undefined &&
    recordList(issuance, "vestings").length === 0
  )
    return snapshot.objectById(termsId)!;
}

function resolveSchedule(
  snapshot: Snapshot,
  issued: OcfIssuance,
  shareScale: number,
  grantQuantity: ExactValue,
  { reconcileRows = true } = {},
): { ok: true; value: VestingSchedule } | ScheduleFailure {
  const v2Terms = textField(issued, "vesting_template_id");
  const precision = 10n ** BigInt(shareScale);
  const rows =
    v2Terms !== undefined && !reconcileRows
      ? []
      : recordList(issued, "vestings");

  if (rows.length > MAX_ROWS)
    throw new ReplayError("calculation_limit", issued.id);
  const materialized = rows
    .map((row, index): DatedTranche => ({
      date: textField(row, "date")!,
      quantity: positiveQuantity(
        ExactValue.fromDecimal(textField(row, "amount")!),
        precision,
        issued.id,
      ),
      source: { kind: "materialized", row: index },
    }))
    .sort(byDate);
  const listedQuantity = total(materialized);
  if (listedQuantity.compare(grantQuantity) > 0)
    throw new ReplayError("overallocated", issued.id);

  if (v2Terms !== undefined) {
    const resolved = resolveVestingStatements(
      snapshot,
      issued.security_id,
      shareScale,
    );
    if (!resolved.ok) return resolved;
    const { tranches, unresolved } = resolved.value;
    const projected: VestingSchedule = {
      tranches: tranches.map(({ date, quantity, ...source }) => ({
        date,
        quantity,
        source: { kind: "statement", ...source },
      })),
      unresolved,
      unallocatedQuantity: zero,
      materialization: "absent",
      precision,
    };
    return {
      ok: true,
      value: {
        ...projected,
        materialization:
          rows.length > 0
            ? checkMaterialization(issued, materialized, resolved.value)
            : "absent",
      },
    };
  }

  const terms = legacyVestingTerms(snapshot, issued);
  if (terms) {
    const resolved = resolveVestingConditions(snapshot, issued.security_id);
    if (!resolved.ok) return resolved;
    const { tranches, unresolved, unallocatedQuantity } = resolved.value;
    return {
      ok: true,
      value: {
        tranches: tranches.map(({ date, quantity, ...source }) => ({
          date,
          quantity,
          source: { kind: "condition", ...source },
        })),
        unresolved,
        unallocatedQuantity,
        materialization: "absent",
        precision: terms.allocation_type === "FRACTIONAL" ? undefined : 1n,
      },
    };
  }

  positiveQuantity(grantQuantity, precision, issued.id);
  return {
    ok: true,
    value: {
      tranches:
        rows.length > 0
          ? materialized
          : [
              {
                date: issued.date,
                quantity: grantQuantity,
                source: { kind: "issuance" },
              },
            ],
      unresolved: [],
      unallocatedQuantity:
        rows.length > 0 ? grantQuantity.subtract(listedQuantity) : zero,
      materialization: rows.length > 0 ? "authoritative" : "absent",
      precision,
    },
  };
}

function applyAccelerations(
  scheduled: DatedTranche[],
  adjustments: readonly OcfTransaction[],
  precision: bigint | undefined,
  accelerated: AccelerationTranche[],
  stockAmounts: AccelerationAmounts | undefined,
) {
  let next = 0;
  for (const transaction of adjustments) {
    const { date, id } = transaction;
    const recorded = ExactValue.fromDecimal(
      textField(transaction, "quantity")!,
    );
    if (recorded.compare(zero) <= 0)
      throw new ReplayError("invalid_acceleration", id);
    const stockAmount = stockAmounts?.get(id);
    if (
      !fitsPrecision(recorded, precision) &&
      (!stockAmount || !fitsPrecision(stockAmount, precision))
    )
      throw new ReplayError("invalid_quantity", id);
    if (stockAmount === null) continue;
    const quantity = stockAmount ?? recorded;
    while (next < scheduled.length && scheduled[next].date <= date) next++;

    const allocations: DatedTranche[] = [];
    let remaining = quantity;
    while (remaining.compare(zero) > 0) {
      const donor = scheduled[next];
      if (!donor) throw new ReplayError("over_acceleration", id);
      const fromDonor =
        donor.quantity.compare(remaining) <= 0 ? donor.quantity : remaining;
      if (fromDonor.compare(zero) > 0)
        allocations.push({ ...donor, quantity: fromDonor });
      remaining = remaining.subtract(fromDonor);
      scheduled[next] = {
        ...donor,
        quantity: donor.quantity.subtract(fromDonor),
      };
      if (scheduled[next].quantity.compare(zero) === 0) next++;
    }
    accelerated.push({
      date,
      quantity,
      source: { kind: "acceleration", transactionId: id, allocations },
    });
  }
}

function donorKey({ date, source }: DatedTranche) {
  return JSON.stringify([date, source]);
}

function remainingSchedule(
  tranches: readonly DatedTranche[],
  accelerated: readonly AccelerationTranche[],
): DatedTranche[] {
  const consumed = new Map<
    string,
    { quantity: ExactValue; transactionId: string }
  >();
  for (const { source } of accelerated) {
    for (const allocation of source.allocations) {
      const key = donorKey(allocation);
      consumed.set(key, {
        quantity: (consumed.get(key)?.quantity ?? zero).add(
          allocation.quantity,
        ),
        transactionId: source.transactionId,
      });
    }
  }
  const remaining = tranches.map((tranche) => {
    if (consumed.size === 0) return tranche;
    const key = donorKey(tranche);
    const used = consumed.get(key);
    if (!used) return tranche;
    if (used.quantity.compare(tranche.quantity) <= 0) {
      consumed.delete(key);
      return { ...tranche, quantity: tranche.quantity.subtract(used.quantity) };
    }
    used.quantity = used.quantity.subtract(tranche.quantity);
    return { ...tranche, quantity: zero };
  });
  for (const { transactionId } of consumed.values())
    throw new ReplayError("changed_acceleration_basis", transactionId);
  return remaining;
}

function accelerationWindows(
  transactions: readonly OcfTransaction[],
  adjustments: readonly OcfTransaction[],
) {
  const evidence = transactions.filter(
    ({ object_type }) =>
      object_type === "TX_VESTING_START" || object_type === "TX_VESTING_EVENT",
  );
  const endsByEvidence = new Map<number, number>();
  let visible = 0;
  for (const [index, adjustment] of adjustments.entries()) {
    while (
      visible < evidence.length &&
      evidence[visible].date <= adjustment.date
    )
      visible++;
    if (visible < evidence.length) endsByEvidence.set(visible, index + 1);
  }
  return endsByEvidence;
}

function replayAccelerations(
  transactions: readonly OcfTransaction[],
  finalSchedule: VestingSchedule,
  resolveBefore: (asOf: string) => ReturnType<typeof resolveSchedule>,
  stockAmounts: AccelerationAmounts | undefined,
) {
  const adjustments = transactions.filter(
    ({ object_type }) => object_type === "TX_VESTING_ACCELERATION",
  );
  if (adjustments.length > MAX_ROWS) throw new ReplayError("calculation_limit");
  const accelerated: AccelerationTranche[] = [];
  let start = 0;
  if (adjustments.length && finalSchedule.materialization !== "authoritative") {
    const windows = accelerationWindows(transactions, adjustments);
    if (windows.size > MAX_PRIOR_SCHEDULES)
      throw new ReplayError("calculation_limit");

    // Process each batch against only its visible schedule evidence.
    for (const end of windows.values()) {
      const result = resolveBefore(adjustments[end - 1].date);
      if (!result.ok) return result;
      applyAccelerations(
        remainingSchedule(result.value.tranches, accelerated),
        adjustments.slice(start, end),
        result.value.precision,
        accelerated,
        stockAmounts,
      );
      start = end;
    }
  }
  const scheduled = remainingSchedule(finalSchedule.tranches, accelerated);
  applyAccelerations(
    scheduled,
    adjustments.slice(start),
    finalSchedule.precision,
    accelerated,
    stockAmounts,
  );
  return { ok: true as const, scheduled, accelerated };
}

/** Resolve vesting from a validated T15 snapshot covering the requested civil date. */
export function replayVesting(
  snapshot: Snapshot,
  securityId: string,
  {
    shareScale = 0,
    termination: evidence,
    stockAccelerationAmounts,
  }: Options = {},
): { ok: true; value: VestingReplay } | ReplayFailure {
  try {
    const { asOf } = snapshot;
    if (!Number.isInteger(shareScale) || shareScale < 0 || shareScale > 10)
      throw new ReplayError("invalid_quantity");
    const security = snapshot.securityById(securityId);
    if (!security) throw new ReplayError("missing_security");
    const { issuance } = security;
    if (security.kind !== "stock" && security.kind !== "compensation")
      throw new ReplayError("unsupported_security", issuance.id);

    const terminationResult = resolveVestingTermination(
      issuance,
      asOf,
      evidence,
    );
    if (!terminationResult.ok)
      throw new ReplayError("invalid_termination", issuance.id);
    const termination = terminationResult.value;
    const transactions: OcfTransaction[] = [];
    for (const transaction of snapshot.transactions) {
      if (transaction.security_id !== securityId) continue;
      if (termination && transaction.date > termination.date) {
        if (transaction.object_type === "TX_VESTING_ACCELERATION")
          throw new ReplayError("invalid_acceleration", transaction.id);
        continue;
      }
      transactions.push(transaction);
    }
    const grantQuantity = positiveQuantity(
      ExactValue.fromDecimal(textField(issuance, "quantity")!),
      undefined,
      issuance.id,
    );
    const scopedSnapshot = {
      ...snapshot,
      asOf: termination?.date ?? asOf,
      transactions,
    };
    const result = resolveSchedule(
      scopedSnapshot,
      issuance,
      shareScale,
      grantQuantity,
    );
    if (!result.ok) return { ...result, sourceId: issuance.id };
    const { unresolved, unallocatedQuantity, materialization } = result.value;
    const adjusted = replayAccelerations(
      transactions,
      result.value,
      (date) =>
        resolveSchedule(
          {
            ...scopedSnapshot,
            asOf: date,
            transactions: transactions.filter(
              (transaction) => transaction.date <= date,
            ),
          },
          issuance,
          shareScale,
          grantQuantity,
          { reconcileRows: false },
        ),
      stockAccelerationAmounts,
    );
    if (!adjusted.ok) return { ...adjusted, sourceId: issuance.id };
    const tranches = [...adjusted.scheduled, ...adjusted.accelerated]
      .filter(
        ({ date, quantity }) =>
          quantity.compare(zero) > 0 &&
          (!termination || date <= termination.date),
      )
      .sort(byDate);
    const vestedQuantity = total(tranches.filter(({ date }) => date <= asOf));
    const unvestedQuantity = grantQuantity.subtract(vestedQuantity);
    return {
      ok: true,
      value: {
        securityId,
        issuanceId: issuance.id,
        issuanceDate: issuance.date,
        termsId:
          textField(issuance, "vesting_terms_id") ??
          textField(issuance, "vesting_template_id"),
        asOf,
        grantQuantity,
        vestedQuantity,
        unvestedQuantity,
        stoppedQuantity: termination ? unvestedQuantity : zero,
        termination,
        tranches,
        unresolved,
        unallocatedQuantity,
        materialization,
      },
    };
  } catch (error) {
    if (error instanceof ReplayError)
      return {
        ok: false,
        code: error.code,
        message: error.message,
        sourceId: error.sourceId,
      };
    if (error instanceof RangeError)
      return {
        ok: false,
        code: "calculation_limit",
        message: messages.calculation_limit,
      };
    throw error;
  }
}
