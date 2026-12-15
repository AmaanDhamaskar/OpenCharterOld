import { reconcileAwardVesting } from "./award-vesting-balances.ts";
import type { AwardVestingBalances } from "./award-vesting-balances.ts";
import { ExactValue } from "./exact-value.ts";
import { compareText } from "./ocf/replay-order.ts";
import { recordList, textField } from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";
import { normalizeStockAccelerations } from "./stock-vesting-acceleration.ts";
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
  readonly sourceId: string;

  constructor(sourceId: string) {
    super("Stock vesting exceeds the aggregate schedule bounds.");
    this.sourceId = sourceId;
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
  function fail(id: string): never {
    throw new StockScheduleLimit(id);
  }
  const earlyBySecurity = new Map<string, EarlyExercise>(
    awards.stockRestrictions.map((restriction) => [
      restriction.issuance.security_id,
      restriction,
    ]),
  );
  const directAcceleratedIds = new Set<string>();
  for (const [id, transactions] of evidence) {
    if (
      !earlyBySecurity.has(id) &&
      !isStockMovement(snapshot.resultParentBySecurityId(id)) &&
      transactions.some(
        ({ object_type }) => object_type === "TX_VESTING_ACCELERATION",
      )
    ) {
      directAcceleratedIds.add(id);
    }
  }
  const normalized = normalizeStockAccelerations(stock, directAcceleratedIds);
  const { adjustments, unresolved } = normalized;
  const scheduleEvidence = new Map(evidence);
  for (const id of directAcceleratedIds) {
    const transactions = evidence.get(id)!;
    scheduleEvidence.set(
      id,
      transactions.map(
        (transaction) => adjustments.get(transaction.id) ?? transaction,
      ),
    );
  }
  const scheduleAt = makeVestingSchedules(
    snapshot,
    new Map(),
    scheduleEvidence,
    fail,
  );
  const originals: OriginalStockVesting[] = [];
  const seeds = new Map<string, ExactValue | UnresolvedStockVesting>();
  const local = new Map<string, UnresolvedStockVesting>();

  function recordDirect(issuance: OcfIssuance) {
    const issuedQuantity = ExactValue.fromDecimal(
      textField(issuance, "quantity")!,
    );
    const origin = { kind: "direct_stock", trigger: issuance } as const;
    const unsupported = unresolved.get(issuance.security_id);
    const issueVesting = (): StockVestingAmounts => {
      const onIssue = scheduleAt(issuance, issuance.date);
      const vestedAtIssue = grossAt(onIssue, issuance.date);
      return vestingAmounts(
        issuedQuantity,
        issuedQuantity.subtract(vestedAtIssue),
      );
    };
    if (unsupported) {
      const restriction = {
        kind: "unresolved",
        reason: "unsupported_acceleration_basis",
        sourceId: unsupported.id,
      } as const;
      seeds.set(issuance.security_id, restriction);
      originals.push({
        issuance,
        origin,
        issuedQuantity,
        atTrigger:
          unsupported.date <= issuance.date ? restriction : issueVesting(),
        beforeMovements: restriction,
        schedule: undefined,
      });
      return;
    }
    const atTrigger = issueVesting();
    const projection = scheduleAt(issuance, asOf);
    const vestedQuantity = grossAt(projection, asOf);
    const unvestedQuantity = issuedQuantity.subtract(vestedQuantity);
    seeds.set(issuance.security_id, unvestedQuantity);
    originals.push({
      issuance,
      origin,
      issuedQuantity,
      atTrigger,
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
    const { earlyExercisedQuantity, movement } = exercise;
    const issuedQuantity = ExactValue.fromInteger(movement.quantity);
    originals.push({
      issuance,
      origin: { kind: "early_exercise", trigger: movement.transaction },
      issuedQuantity,
      atTrigger: vestingAmounts(issuedQuantity, earlyExercisedQuantity),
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

    if (inherited || early) {
      if (scheduled || event) {
        local.set(id, {
          kind: "unresolved",
          reason: "competing_schedule",
          sourceId: scheduled ? issuance.id : event!.id,
        });
      } else if (rsa && !early) {
        local.set(id, {
          kind: "unresolved",
          reason: "missing_schedule",
          sourceId: issuance.id,
        });
      }
    } else if (rsa || scheduled || event) {
      recordDirect(issuance);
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
    const value = stockVesting(instruments, awards.value);
    return { ok: true, value } as const;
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
