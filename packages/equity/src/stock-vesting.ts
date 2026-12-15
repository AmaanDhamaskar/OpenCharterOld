import { reconcileAwardVesting } from "./award-vesting-balances.ts";
import type { AwardVestingBalances } from "./award-vesting-balances.ts";
import { ExactValue } from "./exact-value.ts";
import { compareText } from "./ocf/replay-order.ts";
import { recordList, textField } from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";
import {
  StockVestingLineageError,
  traceStockVesting,
  vestingAmounts,
} from "./stock-vesting-lineage.ts";
import type {
  StockVestingAmounts,
  UnresolvedStockVesting,
} from "./stock-vesting-lineage.ts";
import type { VestingReplay } from "./vesting-replay.ts";
import {
  grossAt,
  makeVestingSchedules,
  VestingScheduleError,
} from "./vesting-schedules.ts";

type Instruments = Parameters<typeof reconcileAwardVesting>[0];
type Terminations = Parameters<typeof reconcileAwardVesting>[1];
type EarlyExercise = AwardVestingBalances["stockRestrictions"][number];

type OriginalStockVesting = {
  readonly issuance: OcfIssuance;
  readonly issuedQuantity: ExactValue;
  readonly origin:
    | { readonly kind: "direct_stock"; readonly trigger: OcfIssuance }
    | { readonly kind: "early_exercise"; readonly trigger: OcfTransaction };
  readonly atTrigger: StockVestingAmounts;
  readonly beforeMovements: StockVestingAmounts;
  readonly schedule: VestingReplay | undefined;
};

class StockScheduleLimit extends Error {
  constructor(readonly sourceId?: string) {
    super("Stock vesting exceeds the aggregate schedule bounds.");
  }
}

function isStockMovement(parent: OcfTransaction | undefined) {
  switch (parent?.object_type) {
    case "TX_STOCK_TRANSFER":
    case "TX_STOCK_CANCELLATION":
    case "TX_STOCK_REPURCHASE":
    case "TX_STOCK_REISSUANCE":
    case "TX_STOCK_CONVERSION":
    case "TX_STOCK_CONSOLIDATION":
      return true;
    default:
      return false;
  }
}

function hasSchedule(issuance: OcfIssuance) {
  return (
    textField(issuance, "vesting_terms_id") !== undefined ||
    recordList(issuance, "vestings").length > 0
  );
}

function stockEvidence(snapshot: Instruments["stock"]["history"]["snapshot"]) {
  const bySecurity = new Map<string, OcfTransaction[]>();
  for (const transaction of snapshot.transactions) {
    switch (transaction.object_type) {
      case "TX_VESTING_START":
      case "TX_VESTING_EVENT":
      case "TX_VESTING_ACCELERATION": {
        const id = textField(transaction, "security_id")!;
        if (snapshot.securityById(id)?.kind !== "stock") break;
        const existing = bySecurity.get(id);
        if (existing) existing.push(transaction);
        else bySecurity.set(id, [transaction]);
        break;
      }
    }
  }
  return bySecurity;
}

function stockVesting(instruments: Instruments, awards: AwardVestingBalances) {
  const { stock } = instruments;
  const { snapshot } = stock.history;
  const { asOf } = snapshot;
  const evidence = stockEvidence(snapshot);
  const scheduleAt = makeVestingSchedules(
    snapshot,
    new Map(),
    evidence,
    (id) => {
      throw new StockScheduleLimit(id);
    },
  );
  const earlyBySecurity = new Map(
    awards.stockRestrictions.map((restriction) => [
      restriction.issuance.security_id,
      restriction,
    ]),
  );
  const originals: OriginalStockVesting[] = [];
  const seeds = new Map<string, ExactValue | UnresolvedStockVesting>();
  const local = new Map<string, UnresolvedStockVesting>();

  function recordDirect(
    issuance: OcfIssuance,
    missing: UnresolvedStockVesting | undefined,
  ) {
    const issuedQuantity = ExactValue.fromDecimal(
      textField(issuance, "quantity")!,
    );
    const origin = { kind: "direct_stock", trigger: issuance } as const;
    if (missing) {
      originals.push({
        issuance,
        issuedQuantity,
        origin,
        atTrigger: missing,
        beforeMovements: missing,
        schedule: undefined,
      });
      seeds.set(issuance.security_id, missing);
      return;
    }

    const onIssue = scheduleAt(issuance, issuance.date);
    const vestedAtIssue = grossAt(onIssue, issuance.date);
    const projection = scheduleAt(issuance, asOf);
    const vestedQuantity = grossAt(projection, asOf);
    const unvestedQuantity = issuedQuantity.subtract(vestedQuantity);
    seeds.set(issuance.security_id, unvestedQuantity);
    originals.push({
      issuance,
      origin,
      issuedQuantity,
      atTrigger: vestingAmounts(
        issuedQuantity,
        issuedQuantity.subtract(vestedAtIssue),
      ),
      beforeMovements: vestingAmounts(issuedQuantity, unvestedQuantity),
      schedule: {
        ...projection.schedule,
        asOf,
        vestedQuantity,
        unvestedQuantity,
      },
    });
  }

  function recordEarly(early: EarlyExercise) {
    const { issuance, exercise, schedule, restrictedQuantity } = early;
    const issuedQuantity = ExactValue.fromInteger(exercise.movement.quantity);
    originals.push({
      issuance,
      origin: { kind: "early_exercise", trigger: exercise.movement.transaction },
      issuedQuantity,
      atTrigger: vestingAmounts(
        issuedQuantity,
        exercise.earlyExercisedQuantity,
      ),
      beforeMovements: vestingAmounts(issuedQuantity, restrictedQuantity),
      schedule,
    });
    seeds.set(issuance.security_id, restrictedQuantity);
  }

  for (const transaction of snapshot.transactions) {
    if (transaction.object_type !== "TX_STOCK_ISSUANCE") continue;
    const id = textField(transaction, "security_id")!;
    const issuance = snapshot.securityById(id)!.issuance;
    const event = evidence.get(id)?.[0];
    const scheduled = hasSchedule(issuance);
    const rsa = textField(issuance, "issuance_type") === "RSA";
    const inherited = isStockMovement(snapshot.resultParentBySecurityId(id));
    const early = earlyBySecurity.get(issuance.security_id);

    if (scheduled || event) {
      if (inherited || early)
        local.set(id, {
          kind: "unresolved",
          reason: "competing_schedule",
          sourceId: scheduled ? issuance.id : event!.id,
        });
      else recordDirect(issuance, undefined);
    } else if (rsa && !early) {
      const missing = {
        kind: "unresolved",
        reason: "missing_schedule",
        sourceId: issuance.id,
      } as const;
      if (inherited) local.set(id, missing);
      else recordDirect(issuance, missing);
    }

    if (early) recordEarly(early);
  }

  originals.sort((left, right) =>
    compareText(left.issuance.security_id, right.issuance.security_id),
  );
  return {
    asOf,
    awards,
    originals,
    current: traceStockVesting(stock, seeds, local),
  };
}

/** Combine the stock and award projections from one checked ledger revision. */
export function reconcileStockVesting(
  instruments: Instruments,
  terminationEvidence?: Terminations,
) {
  const awards = reconcileAwardVesting(instruments, terminationEvidence);
  if (!awards.ok) return awards;
  try {
    return { ok: true, value: stockVesting(instruments, awards.value) } as const;
  } catch (error) {
    if (error instanceof VestingScheduleError) return error.failure;
    if (error instanceof StockVestingLineageError)
      return {
        ok: false,
        code: error.code,
        message: error.message,
        sourceId: error.sourceId,
      } as const;
    if (error instanceof StockScheduleLimit || error instanceof RangeError)
      return {
        ok: false,
        code: "calculation_limit",
        message:
          error instanceof StockScheduleLimit
            ? error.message
            : "Stock vesting exceeds the exact arithmetic bounds.",
        sourceId:
          error instanceof StockScheduleLimit ? error.sourceId : undefined,
      } as const;
    throw error;
  }
}
