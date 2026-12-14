import { ExactValue } from "./exact-value.ts";
import type { replayInstruments } from "./instrument-replay.ts";
import { textField, textList } from "./ocf/relationship-types.ts";
import type {
  OcfIssuance,
  OcfRecord,
  OcfTransaction,
} from "./ocf/relationship-types.ts";

type Instruments = Extract<
  ReturnType<typeof replayInstruments>,
  { ok: true }
>["value"];

type Disposal = {
  readonly transaction: OcfTransaction;
  readonly issuance: OcfIssuance;
  readonly originalGrant?: OcfIssuance;
  remaining: bigint;
};

type PlanChange = Readonly<{ quantity: bigint }> &
  (
    | Readonly<{ kind: "amendment"; source: OcfTransaction }>
    | Readonly<{ kind: "award" | "stock"; source: OcfIssuance }>
    | Readonly<{
        kind: "return";
        source: OcfTransaction;
        issuance: OcfIssuance;
        disposal: OcfTransaction;
        originalGrant?: OcfIssuance;
      }>
  );

type PlanBalance = Readonly<{
  authorized: bigint;
  authorizationSourceId: string;
  charged: bigint;
  returned: bigint;
  committed: bigint;
  available: bigint;
}>;

type PlanDay = PlanBalance &
  Readonly<{
    date: string;
    changes: readonly PlanChange[];
  }>;

type PlanState = {
  plan: OcfRecord;
  initialAuthorized: bigint;
  authorized: bigint;
  authorizationSourceId: string;
  charged: bigint;
  returned: bigint;
  changes: PlanChange[];
  history: PlanDay[];
  firstOverdraw?: PlanDay;
};

const failures = {
  invalid_plan_reserve:
    "A plan reserve must be a nonnegative whole-share amount.",
  invalid_pool_return: "A pool return must be a positive whole-share amount.",
  pool_return_exceeds_disposal:
    "A pool return exceeds the unreturned quantity disposed of for this security.",
  inconsistent_stock_plan:
    "A replacement stock issuance changes its source plan attribution.",
  numeric_limit: "A plan amount exceeds the exact arithmetic limits.",
} as const;

class PlanReplayError extends Error {
  readonly code: keyof typeof failures;
  readonly sourceId: string;

  constructor(code: keyof typeof failures, sourceId: string) {
    super(failures[code]);
    this.code = code;
    this.sourceId = sourceId;
  }
}

function quantityOf(record: OcfRecord, field: string): ExactValue {
  try {
    return ExactValue.fromDecimal(textField(record, field)!);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new PlanReplayError("numeric_limit", record.id);
  }
}

function reserveOf(record: OcfRecord, field: string): bigint {
  const amount = quantityOf(record, field);
  if (amount.denominator !== 1n || amount.numerator < 0n)
    throw new PlanReplayError("invalid_plan_reserve", record.id);
  return amount.numerator;
}

function balanceOf(plan: PlanState): PlanBalance {
  const { authorized, authorizationSourceId, charged, returned } = plan;
  const committed = charged - returned;
  return {
    authorized,
    authorizationSourceId,
    charged,
    returned,
    committed,
    available: authorized - committed,
  };
}

function replay(instruments: Instruments) {
  const { snapshot } = instruments.stock.history;
  const awardMovements = new Map(
    instruments.awards.movements.map((movement) => [
      movement.transaction.id,
      movement,
    ]),
  );
  const plans = new Map<string, PlanState>();
  for (const plan of snapshot.records) {
    if (plan.object_type !== "STOCK_PLAN") continue;
    const initialAuthorized = reserveOf(plan, "initial_shares_reserved");
    plans.set(plan.id, {
      plan,
      initialAuthorized,
      authorized: initialAuthorized,
      authorizationSourceId: plan.id,
      charged: 0n,
      returned: 0n,
      changes: [],
      history: [],
    });
  }

  const mixedPlans = Symbol("mixed stock plan attribution");
  const stockPlans = new Map<string, string | typeof mixedPlans | undefined>();
  const disposals = new Map<string, Disposal>();
  const changed = new Set<PlanState>();

  function add(planId: string, change: PlanChange) {
    const plan = plans.get(planId)!;
    switch (change.kind) {
      case "amendment":
        plan.authorized = change.quantity;
        plan.authorizationSourceId = change.source.id;
        break;
      case "award":
      case "stock":
        plan.charged += change.quantity;
        break;
      case "return":
        plan.returned += change.quantity;
        break;
    }
    plan.changes.push(Object.freeze(change));
    changed.add(plan);
  }

  function closeDay(date: string) {
    for (const plan of changed) {
      const day = Object.freeze({
        date,
        ...balanceOf(plan),
        changes: Object.freeze(plan.changes),
      });
      plan.history.push(day);
      if (day.available < 0n) plan.firstOverdraw ??= day;
      plan.changes = [];
    }
    changed.clear();
  }

  function issue(issuance: OcfIssuance) {
    const planId = textField(issuance, "stock_plan_id");
    const parent = snapshot.resultParentBySecurityId(issuance.security_id);
    const kind =
      issuance.object_type === "TX_STOCK_ISSUANCE" ? "stock" : "award";

    if (kind === "award") {
      if (parent) return;
    } else {
      const award = parent && awardMovements.get(parent.id);
      if (award) {
        stockPlans.set(issuance.security_id, award.source.stockPlanId);
        return;
      }
      if (parent?.object_type.startsWith("TX_STOCK_")) {
        const sourceIds =
          parent.object_type === "TX_STOCK_CONSOLIDATION"
            ? textList(parent, "security_ids")
            : [textField(parent, "security_id")!];
        const first = stockPlans.get(sourceIds[0]);
        const inherited = sourceIds.every((id) => stockPlans.get(id) === first)
          ? first
          : mixedPlans;
        if (planId !== undefined && planId !== inherited)
          throw new PlanReplayError("inconsistent_stock_plan", issuance.id);
        stockPlans.set(issuance.security_id, inherited);
        return;
      }
      stockPlans.set(issuance.security_id, planId);
    }
    // T16 and T17 already checked the exact, positive, integral issuance quantity.
    if (planId !== undefined)
      add(planId, {
        kind,
        source: issuance,
        quantity: quantityOf(issuance, "quantity").numerator,
      });
  }

  function returnToPool(transaction: OcfTransaction) {
    const amount = quantityOf(transaction, "quantity");
    if (amount.denominator !== 1n || amount.numerator <= 0n)
      throw new PlanReplayError("invalid_pool_return", transaction.id);
    const disposal = disposals.get(textField(transaction, "security_id")!);
    if (!disposal || amount.numerator > disposal.remaining)
      throw new PlanReplayError("pool_return_exceeds_disposal", transaction.id);
    disposal.remaining -= amount.numerator;
    add(textField(transaction, "stock_plan_id")!, {
      kind: "return",
      source: transaction,
      quantity: amount.numerator,
      issuance: disposal.issuance,
      disposal: disposal.transaction,
      originalGrant: disposal.originalGrant,
    });
  }

  let date: string | undefined;
  for (const transaction of snapshot.transactions) {
    if (date !== undefined && date !== transaction.date) closeDay(date);
    date = transaction.date;
    switch (transaction.object_type) {
      case "TX_STOCK_PLAN_POOL_ADJUSTMENT":
        add(textField(transaction, "stock_plan_id")!, {
          kind: "amendment",
          source: transaction,
          quantity: reserveOf(transaction, "shares_reserved"),
        });
        break;
      case "TX_EQUITY_COMPENSATION_ISSUANCE":
      case "TX_PLAN_SECURITY_ISSUANCE":
      case "TX_STOCK_ISSUANCE":
        issue(transaction as OcfIssuance);
        break;
      case "TX_EQUITY_COMPENSATION_CANCELLATION":
      case "TX_PLAN_SECURITY_CANCELLATION": {
        const movement = awardMovements.get(transaction.id)!;
        disposals.set(movement.source.issuance.security_id, {
          transaction,
          issuance: movement.source.issuance,
          originalGrant: movement.source.originalIssuance,
          remaining: movement.quantity,
        });
        break;
      }
      case "TX_STOCK_CANCELLATION":
      case "TX_STOCK_REPURCHASE": {
        const securityId = textField(transaction, "security_id")!;
        disposals.set(securityId, {
          transaction,
          issuance: snapshot.securityById(securityId)!.issuance,
          remaining: quantityOf(transaction, "quantity").numerator,
        });
        break;
      }
      case "TX_STOCK_PLAN_RETURN_TO_POOL":
        returnToPool(transaction);
        break;
    }
  }
  if (date !== undefined) closeDay(date);

  return Object.freeze(
    [...plans.values()].map((plan) =>
      Object.freeze({
        plan: plan.plan,
        initialAuthorized: plan.initialAuthorized,
        ...balanceOf(plan),
        history: Object.freeze(plan.history),
        firstOverdraw: plan.firstOverdraw,
      }),
    ),
  );
}

/** Reconstruct dated plan capacity from the checked T17 result for the same cutoff. */
export function replayPlans(instruments: Instruments) {
  try {
    return { ok: true, value: replay(instruments) } as const;
  } catch (error) {
    if (!(error instanceof PlanReplayError)) throw error;
    return {
      ok: false,
      code: error.code,
      sourceId: error.sourceId,
      message: error.message,
    } as const;
  }
}
