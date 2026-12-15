import { ExactValue } from "./exact-value.ts";
import type { replayInstruments } from "./instrument-replay.ts";
import { effectiveDate } from "./ocf/object-relationships.ts";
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
  readonly awardPlanId?: string;
  readonly stockClassId: string | undefined;
  units: ExactValue;
  remaining: bigint;
};

type PlanChange =
  | Readonly<{
      kind: "split";
      source: OcfTransaction;
      splitSourceIds: readonly string[];
      ratio: ExactValue;
    }>
  | (Readonly<{ quantity: bigint }> &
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
      ));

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
  classIds: ReadonlySet<string>;
  initialAuthorized: bigint;
  authorized: bigint;
  authorizationSourceId: string;
  charged: bigint;
  returned: bigint;
  unsettledAwards: bigint;
  changes: PlanChange[];
  history: PlanDay[];
  firstOverdraw?: PlanDay;
};

type ClassSplits = { ratio: ExactValue; sources: OcfTransaction[] };

const failures = {
  invalid_plan_reserve:
    "A plan reserve must be a nonnegative whole-share amount.",
  invalid_pool_return: "A pool return must be a positive whole-share amount.",
  pool_return_exceeds_disposal:
    "A pool return exceeds the unreturned quantity disposed of for this security.",
  inconsistent_stock_plan:
    "A replacement stock issuance changes its source plan attribution.",
  unresolved_plan_split:
    "The ledger does not establish a common share unit for this plan or return.",
  fractional_plan_split:
    "A split produces a fractional plan quantity without a rounding policy.",
  plan_split_work_limit: "Plan split replay exceeds the plan update limit.",
  plan_return_work_limit: "Plan return replay exceeds the class check limit.",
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

const ONE = ExactValue.fromInteger(1n);
const MAX_SPLIT_PLAN_UPDATES = 100_000;
const MAX_RETURN_CLASS_CHECKS = 100_000;

function exact(record: OcfRecord, calculate: () => ExactValue): ExactValue {
  try {
    return calculate();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new PlanReplayError("numeric_limit", record.id);
  }
}

function quantityOf(record: OcfRecord, field: string): ExactValue {
  return exact(record, () => ExactValue.fromDecimal(textField(record, field)!));
}

function convertShares(quantity: bigint, ratio: ExactValue, source: OcfRecord) {
  const amount = exact(source, () =>
    ExactValue.fromInteger(quantity).multiply(ratio),
  );
  if (amount.denominator !== 1n)
    throw new PlanReplayError("fractional_plan_split", source.id);
  return amount.numerator;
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
  const { history } = instruments.stock;
  const { snapshot } = history;
  const awardMovements = new Map(
    instruments.awards.movements.map((movement) => [
      movement.transaction.id,
      movement,
    ]),
  );
  const plans = new Map<string, PlanState>();
  const plansByClass = new Map<string, PlanState[]>();
  for (const plan of snapshot.records) {
    if (plan.object_type !== "STOCK_PLAN") continue;
    const initialAuthorized = reserveOf(plan, "initial_shares_reserved");
    const legacyClass = textField(plan, "stock_class_id");
    const classIds = new Set(
      legacyClass === undefined
        ? textList(plan, "stock_class_ids")
        : [legacyClass],
    );
    const state: PlanState = {
      plan,
      classIds,
      initialAuthorized,
      authorized: initialAuthorized,
      authorizationSourceId: plan.id,
      charged: 0n,
      returned: 0n,
      unsettledAwards: 0n,
      changes: [],
      history: [],
    };
    plans.set(plan.id, state);
    for (const classId of classIds) {
      const classPlans = plansByClass.get(classId);
      if (classPlans) classPlans.push(state);
      else plansByClass.set(classId, [state]);
    }
  }

  const mixedPlans = Symbol("mixed stock plan attribution");
  const stockPlans = new Map<string, string | typeof mixedPlans | undefined>();
  const disposals = new Map<string, Disposal>();
  const changed = new Set<PlanState>();
  const classUnits = new Map<string, ExactValue>();
  const planUnits = new Map<PlanState, ExactValue | null>();
  let splitUpdates = 0;
  let returnClassChecks = 0;

  function unitsFor(classId: string | undefined) {
    return (classId === undefined ? undefined : classUnits.get(classId)) ?? ONE;
  }

  function countReturnClassCheck(transaction: OcfTransaction) {
    if (++returnClassChecks > MAX_RETURN_CLASS_CHECKS)
      throw new PlanReplayError("plan_return_work_limit", transaction.id);
  }

  function commonPlanUnits(plan: PlanState, transaction: OcfTransaction) {
    const cached = planUnits.get(plan);
    if (cached !== undefined) return cached;

    let units: ExactValue | undefined;
    for (const classId of plan.classIds) {
      countReturnClassCheck(transaction);
      const candidate = unitsFor(classId);
      if (units !== undefined && units.compare(candidate) !== 0) {
        planUnits.set(plan, null);
        return null;
      }
      units = candidate;
    }
    const common = units ?? null;
    planUnits.set(plan, common);
    return common;
  }

  function disposalClass(
    stockClassId: string | undefined,
    awardPlan: PlanState | undefined,
  ) {
    // Every split during an active plan must apply the same ratio to all its
    // classes, so any plan class measures the change since a classless disposal.
    return stockClassId ?? awardPlan?.classIds.values().next().value;
  }

  function applySplits(date: string, transactions: readonly OcfTransaction[]) {
    const classSplits = new Map<string, ClassSplits>();
    const amended = new Set<string>();
    for (const transaction of transactions) {
      if (transaction.object_type === "TX_STOCK_PLAN_POOL_ADJUSTMENT")
        amended.add(textField(transaction, "stock_plan_id")!);
      const split = history.splitById(transaction.id);
      if (!split || split.direction === "unchanged") continue;
      const change = classSplits.get(split.stockClassId) ?? {
        ratio: ONE,
        sources: [],
      };
      change.ratio = exact(transaction, () =>
        change.ratio.multiply(split.ratio),
      );
      change.sources.push(transaction);
      classSplits.set(split.stockClassId, change);
      classUnits.set(
        split.stockClassId,
        exact(transaction, () =>
          unitsFor(split.stockClassId).multiply(split.ratio),
        ),
      );
    }

    const affected = new Map<
      PlanState,
      { ratio: ExactValue; splits: ClassSplits[] }
    >();
    for (const [classId, split] of classSplits) {
      if (split.ratio.compare(ONE) === 0) continue;
      for (const plan of plansByClass.get(classId) ?? []) {
        const start = effectiveDate(plan.plan);
        splitUpdates += split.sources.length;
        if (splitUpdates > MAX_SPLIT_PLAN_UPDATES)
          throw new PlanReplayError(
            "plan_split_work_limit",
            split.sources[0].id,
          );
        if (start !== undefined && start >= date) continue;
        const entry = affected.get(plan) ?? { ratio: split.ratio, splits: [] };
        if (entry.ratio.compare(split.ratio) !== 0)
          throw new PlanReplayError(
            "unresolved_plan_split",
            split.sources[0].id,
          );
        entry.splits.push(split);
        affected.set(plan, entry);
      }
    }

    for (const [plan, { ratio, splits }] of affected) {
      const source = splits[0].sources[0];
      if (splits.length !== plan.classIds.size || plan.unsettledAwards !== 0n)
        throw new PlanReplayError("unresolved_plan_split", source.id);
      if (!amended.has(plan.plan.id)) {
        if (
          plan.authorizationSourceId === plan.plan.id &&
          effectiveDate(plan.plan) === undefined &&
          plan.authorized !== 0n
        )
          throw new PlanReplayError("unresolved_plan_split", source.id);
        plan.authorized = convertShares(plan.authorized, ratio, source);
      }
      plan.charged = convertShares(plan.charged, ratio, source);
      plan.returned = convertShares(plan.returned, ratio, source);
      planUnits.delete(plan);
      plan.changes.push(
        Object.freeze({
          kind: "split",
          source,
          splitSourceIds: Object.freeze(
            splits.flatMap(({ sources }) => sources.map(({ id }) => id)),
          ),
          ratio,
        }),
      );
      changed.add(plan);
    }
  }

  function add(planId: string, change: Exclude<PlanChange, { kind: "split" }>) {
    const plan = plans.get(planId)!;
    switch (change.kind) {
      case "amendment":
        plan.authorized = change.quantity;
        plan.authorizationSourceId = change.source.id;
        break;
      case "award":
        plan.unsettledAwards += change.quantity;
        plan.charged += change.quantity;
        break;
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
        const awardPlan = award.source.stockPlanId;
        stockPlans.set(issuance.security_id, awardPlan);
        if (awardPlan !== undefined)
          plans.get(awardPlan)!.unsettledAwards -= quantityOf(
            issuance,
            "quantity",
          ).numerator;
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

  function canCreditClass(
    plan: PlanState,
    classId: string | undefined,
    transaction: OcfTransaction,
  ) {
    if (classId !== undefined && plan.classIds.has(classId)) return true;
    const destinationUnits = commonPlanUnits(plan, transaction);
    return destinationUnits?.compare(unitsFor(classId)) === 0;
  }

  function returnToPool(transaction: OcfTransaction) {
    const amount = quantityOf(transaction, "quantity");
    if (amount.denominator !== 1n || amount.numerator <= 0n)
      throw new PlanReplayError("invalid_pool_return", transaction.id);
    const disposal = disposals.get(textField(transaction, "security_id")!);
    if (!disposal)
      throw new PlanReplayError("pool_return_exceeds_disposal", transaction.id);
    const plan = plans.get(textField(transaction, "stock_plan_id")!)!;
    const { awardPlanId, stockClassId } = disposal;
    const awardPlan =
      awardPlanId === undefined ? undefined : plans.get(awardPlanId);
    if (stockClassId === undefined && awardPlan !== undefined) {
      const grantDate = disposal.originalGrant!.date;
      let hasCandidate = false;
      for (const candidate of awardPlan.classIds) {
        countReturnClassCheck(transaction);
        const stockClass = snapshot.objectById(candidate);
        if (!stockClass || (effectiveDate(stockClass) ?? grantDate) > grantDate)
          continue;
        hasCandidate = true;
        if (!canCreditClass(plan, candidate, transaction))
          throw new PlanReplayError("unresolved_plan_split", transaction.id);
      }
      if (!hasCandidate)
        throw new PlanReplayError("unresolved_plan_split", transaction.id);
    } else if (!canCreditClass(plan, stockClassId, transaction)) {
      throw new PlanReplayError("unresolved_plan_split", transaction.id);
    }

    // After cancellation, split replay enforces the same changes for all
    // source plan classes. Every eligible candidate has the same remaining
    // capacity and credits the same recorded amount in the return day's units.
    const units = unitsFor(disposalClass(stockClassId, awardPlan));
    if (disposal.units.compare(units) !== 0) {
      const ratio = exact(transaction, () => units.divide(disposal.units));
      disposal.remaining = convertShares(
        disposal.remaining,
        ratio,
        transaction,
      );
      disposal.units = units;
    }
    if (amount.numerator > disposal.remaining)
      throw new PlanReplayError("pool_return_exceeds_disposal", transaction.id);
    disposal.remaining -= amount.numerator;
    add(plan.plan.id, {
      kind: "return",
      source: transaction,
      quantity: amount.numerator,
      issuance: disposal.issuance,
      disposal: disposal.transaction,
      originalGrant: disposal.originalGrant,
    });
  }

  function apply(transaction: OcfTransaction) {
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
        const { stockPlanId, stockClassId } = movement.source;
        const awardPlan =
          stockPlanId === undefined ? undefined : plans.get(stockPlanId);
        if (awardPlan) awardPlan.unsettledAwards -= movement.quantity;
        disposals.set(movement.source.issuance.security_id, {
          transaction,
          issuance: movement.source.issuance,
          originalGrant: movement.source.originalIssuance,
          awardPlanId: stockPlanId,
          stockClassId,
          units: unitsFor(disposalClass(stockClassId, awardPlan)),
          remaining: movement.quantity,
        });
        break;
      }
      case "TX_STOCK_CANCELLATION":
      case "TX_STOCK_REPURCHASE": {
        const securityId = textField(transaction, "security_id")!;
        const issuance = snapshot.securityById(securityId)!.issuance;
        const stockClassId = textField(issuance, "stock_class_id")!;
        disposals.set(securityId, {
          transaction,
          issuance,
          stockClassId,
          units: unitsFor(stockClassId),
          remaining: quantityOf(transaction, "quantity").numerator,
        });
        break;
      }
      case "TX_STOCK_PLAN_RETURN_TO_POOL":
        returnToPool(transaction);
        break;
    }
  }

  for (
    let start = 0, end = 0;
    start < snapshot.transactions.length;
    start = end
  ) {
    const { date } = snapshot.transactions[start];
    while (snapshot.transactions[end]?.date === date) end += 1;
    const transactions = snapshot.transactions.slice(start, end);
    applySplits(date, transactions);
    for (const transaction of transactions) apply(transaction);
    closeDay(date);
  }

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
