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
const MAX_ACCELERATION_PROOFS = 8;

const messages = {
  missing_security: "The security was not issued by the cutoff.",
  unsupported_security:
    "Vesting replay supports stock and equity compensation.",
  invalid_quantity:
    "A quantity is outside the grant's supported precision or range.",
  invalid_termination:
    "Termination evidence is invalid or conflicts for this security.",
  invalid_acceleration:
    "Accelerated vesting requires a positive amount on or before termination.",
  over_acceleration:
    "The acceleration exceeds the remaining dated tranches after its date.",
  changed_acceleration_basis:
    "Later vesting evidence changes the allocation of an earlier acceleration.",
  overallocated: "Materialized vesting exceeds the issued quantity.",
  materialization_mismatch:
    "Materialized vesting disagrees with the template tranches.",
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

interface Options {
  readonly shareScale?: number;
  readonly termination?: VestingTermination;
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

function positiveQuantity(
  value: ExactValue,
  precision: bigint | undefined,
  sourceId: string,
) {
  if (
    value.compare(zero) <= 0 ||
    (precision !== undefined && precision % value.denominator !== 0n)
  )
    throw new ReplayError("invalid_quantity", sourceId);
  return value;
}

function total(tranches: readonly { readonly quantity: ExactValue }[]) {
  return tranches.reduce((sum, { quantity }) => sum.add(quantity), zero);
}

function byDate(left: { date: string }, right: { date: string }) {
  return compareText(left.date, right.date);
}

function dateTotals(tranches: readonly DatedTranche[]) {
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
  projected: VestingSchedule,
): Materialization {
  const actual = dateTotals(materialized);
  const expected = dateTotals(projected.tranches);
  for (const [date, quantity] of expected) {
    if ((actual.get(date) ?? zero).compare(quantity) < 0)
      throw new ReplayError("materialization_mismatch", issued.id);
  }

  // Remaining rows can project pending quantities but cannot provide the
  // evidence to date them. The complete schedule must agree once resolved.
  const extra = total(materialized).subtract(total(projected.tranches));
  const pending = total(projected.unresolved);
  if (extra.compare(pending) > 0)
    throw new ReplayError("materialization_mismatch", issued.id);
  return pending.compare(zero) === 0 ? "matched" : "pending";
}

function resolveSchedule(
  snapshot: Snapshot,
  issued: OcfIssuance,
  shareScale: number,
  grantQuantity: ExactValue,
): { ok: true; value: VestingSchedule } | ScheduleFailure {
  const v1Terms = textField(issued, "vesting_terms_id");
  const v2Terms = textField(issued, "vesting_template_id");
  const precision = 10n ** BigInt(shareScale);
  const rows = recordList(issued, "vestings");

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
            ? checkMaterialization(issued, materialized, projected)
            : "absent",
      },
    };
  }

  if (rows.length === 0 && v1Terms !== undefined) {
    const resolved = resolveVestingConditions(snapshot, issued.security_id);
    if (!resolved.ok) return resolved;
    const { tranches, unresolved, unallocatedQuantity } = resolved.value;
    const terms = snapshot.objectById(v1Terms)!;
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

function accelerate(
  schedule: VestingSchedule,
  adjustments: readonly OcfTransaction[],
  termination: VestingTermination | undefined,
) {
  if (adjustments.length > MAX_ROWS) throw new ReplayError("calculation_limit");
  const scheduled = schedule.tranches.slice();
  const accelerated: AccelerationTranche[] = [];
  let next = 0;
  for (const transaction of adjustments) {
    const { date, id } = transaction;
    const quantity = ExactValue.fromDecimal(
      textField(transaction, "quantity")!,
    );
    if (quantity.compare(zero) <= 0 || (termination && date > termination.date))
      throw new ReplayError("invalid_acceleration", id);
    positiveQuantity(quantity, schedule.precision, id);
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
  return { scheduled, accelerated };
}

function sameAllocation(left: DatedTranche, right: DatedTranche) {
  return (
    left.date === right.date &&
    left.quantity.compare(right.quantity) === 0 &&
    JSON.stringify(left.source) === JSON.stringify(right.source)
  );
}

function verifyAccelerationDates(
  snapshot: Snapshot,
  issued: OcfIssuance,
  shareScale: number,
  grantQuantity: ExactValue,
  adjustments: readonly OcfTransaction[],
  accelerated: readonly AccelerationTranche[],
  termination: VestingTermination | undefined,
): ReplayFailure | undefined {
  const evidence = snapshot.transactions.filter(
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
  if (endsByEvidence.size > MAX_ACCELERATION_PROOFS)
    throw new ReplayError("calculation_limit", issued.id);

  // Between recorded starts and events the original plan is unchanged.
  // Verify an entire prefix at the latest adjustment in each such interval.
  for (const end of endsByEvidence.values()) {
    const asOf = adjustments[end - 1].date;
    const transactions = snapshot.transactions.filter(
      ({ date }) => date <= asOf,
    );
    const result = resolveSchedule(
      { ...snapshot, asOf, transactions },
      issued,
      shareScale,
      grantQuantity,
    );
    if (!result.ok) return { ...result, sourceId: issued.id };
    const dated = accelerate(
      result.value,
      adjustments.slice(0, end),
      termination,
    );
    for (const [index, tranche] of dated.accelerated.entries()) {
      const actual = tranche.source.allocations;
      const expected = accelerated[index].source.allocations;
      if (
        actual.length !== expected.length ||
        !actual.every((piece, part) => sameAllocation(piece, expected[part]))
      )
        throw new ReplayError(
          "changed_acceleration_basis",
          tranche.source.transactionId,
        );
    }
  }
}

/** Resolve vesting from a validated T15 snapshot covering the requested civil date. */
export function replayVesting(
  snapshot: Snapshot,
  securityId: string,
  { shareScale = 0, termination: evidence }: Options = {},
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
      snapshot.transactions,
      asOf,
      evidence,
    );
    if (!terminationResult.ok)
      throw new ReplayError("invalid_termination", issuance.id);
    const termination = terminationResult.value;
    const transactions = snapshot.transactions.filter(
      (transaction) => transaction.security_id === securityId,
    );
    const grantQuantity = positiveQuantity(
      ExactValue.fromDecimal(textField(issuance, "quantity")!),
      undefined,
      issuance.id,
    );
    const scopedSnapshot = { ...snapshot, transactions };
    const result = resolveSchedule(
      scopedSnapshot,
      issuance,
      shareScale,
      grantQuantity,
    );
    if (!result.ok) return { ...result, sourceId: issuance.id };
    const { unresolved, unallocatedQuantity, materialization } = result.value;
    const adjustments = transactions.filter(
      (transaction) => transaction.object_type === "TX_VESTING_ACCELERATION",
    );
    const { scheduled, accelerated } = accelerate(
      result.value,
      adjustments,
      termination,
    );
    if (adjustments.length && materialization !== "authoritative") {
      const failure = verifyAccelerationDates(
        scopedSnapshot,
        issuance,
        shareScale,
        grantQuantity,
        adjustments,
        accelerated,
        termination,
      );
      if (failure) return failure;
    }
    const tranches = [...scheduled, ...accelerated]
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
