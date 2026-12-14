import {
  recordField,
  recordList,
  rejectRelationship,
  textField,
  textList,
} from "./relationship-types.ts";
import type {
  IssuedSecurity,
  JsonFields,
  OcfIssuance,
  OcfRecord,
  OcfTransaction,
  SecurityKind,
} from "./relationship-types.ts";

interface TransactionPolicy {
  issuance?: SecurityKind;
  subject?: SecurityKind | "vesting" | "pool_return";
  result?: SecurityKind;
  priority?: number;
}

const stock = { subject: "stock" } as const;
const compensation = { subject: "compensation" } as const;
const convertible = { subject: "convertible" } as const;
const warrant = { subject: "warrant" } as const;
const vesting = { subject: "vesting" } as const;
// A missing policy denies a schema-valid operation with no replay contract.
export const transactionPolicies: Record<
  OcfTransaction["object_type"],
  TransactionPolicy | undefined
> = {
  CE_STAKEHOLDER_RELATIONSHIP: {},
  CE_STAKEHOLDER_STATUS: {},
  TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT: { priority: 0 },
  TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT: { priority: 0 },
  TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT: { priority: 0 },
  TX_STOCK_CLASS_SPLIT: { priority: 0 },
  TX_STOCK_PLAN_POOL_ADJUSTMENT: { priority: 0 },
  TX_STOCK_PLAN_RETURN_TO_POOL: { subject: "pool_return", priority: 5 },
  TX_STOCK_ISSUANCE: { issuance: "stock" },
  TX_STOCK_ACCEPTANCE: stock,
  TX_STOCK_CANCELLATION: stock,
  TX_STOCK_CONSOLIDATION: { ...stock, result: "stock" },
  TX_STOCK_CONVERSION: { ...stock, result: "stock" },
  TX_STOCK_REISSUANCE: { ...stock, result: "stock" },
  TX_STOCK_REPURCHASE: stock,
  TX_STOCK_RETRACTION: undefined,
  TX_STOCK_TRANSFER: { ...stock, result: "stock" },
  TX_CONVERTIBLE_ISSUANCE: { issuance: "convertible" },
  TX_CONVERTIBLE_ACCEPTANCE: convertible,
  TX_CONVERTIBLE_CANCELLATION: convertible,
  TX_CONVERTIBLE_CONVERSION: { ...convertible, result: "stock" },
  TX_CONVERTIBLE_RETRACTION: undefined,
  TX_CONVERTIBLE_TRANSFER: { ...convertible, result: "convertible" },
  TX_EQUITY_COMPENSATION_ISSUANCE: { issuance: "compensation" },
  TX_EQUITY_COMPENSATION_ACCEPTANCE: compensation,
  TX_EQUITY_COMPENSATION_CANCELLATION: compensation,
  TX_EQUITY_COMPENSATION_EXERCISE: { ...compensation, result: "stock" },
  TX_EQUITY_COMPENSATION_RELEASE: { ...compensation, result: "stock" },
  TX_EQUITY_COMPENSATION_REPRICING: undefined,
  TX_EQUITY_COMPENSATION_RETRACTION: undefined,
  TX_EQUITY_COMPENSATION_TRANSFER: { ...compensation, result: "compensation" },
  TX_PLAN_SECURITY_ISSUANCE: { issuance: "compensation" },
  TX_PLAN_SECURITY_ACCEPTANCE: compensation,
  TX_PLAN_SECURITY_CANCELLATION: compensation,
  TX_PLAN_SECURITY_EXERCISE: { ...compensation, result: "stock" },
  TX_PLAN_SECURITY_RELEASE: { ...compensation, result: "stock" },
  TX_PLAN_SECURITY_RETRACTION: undefined,
  TX_PLAN_SECURITY_TRANSFER: { ...compensation, result: "compensation" },
  TX_WARRANT_ISSUANCE: { issuance: "warrant" },
  TX_WARRANT_ACCEPTANCE: warrant,
  TX_WARRANT_CANCELLATION: warrant,
  TX_WARRANT_EXERCISE: { ...warrant, result: "stock" },
  TX_WARRANT_RETRACTION: undefined,
  TX_WARRANT_TRANSFER: { ...warrant, result: "warrant" },
  TX_VESTING_START: { ...vesting, priority: 1 },
  TX_VESTING_EVENT: { ...vesting, priority: 2 },
  TX_VESTING_ACCELERATION: { ...vesting, priority: 3 },
};

export interface SecurityRelationships {
  securityById(id: string): IssuedSecurity;
  objectById(id: string, type: OcfRecord["object_type"]): OcfRecord;
  depend(item: OcfTransaction, dependency: OcfTransaction): void;
  claimResult(issuance: OcfIssuance, parent: OcfTransaction): void;
  vestingEvent(event: OcfTransaction, issuance: OcfIssuance): void;
  triggerById(issuance: OcfIssuance, id: string): JsonFields | undefined;
  stockConversionTargets(classId: string): ReadonlySet<string> | undefined;
}

export function issuanceTriggers(
  issuance: OcfIssuance,
): Map<string, JsonFields> {
  const triggers = new Map<string, JsonFields>();
  for (const field of ["conversion_triggers", "exercise_triggers"]) {
    for (const trigger of recordList(issuance, field)) {
      const id = textField(trigger, "trigger_id")!;
      if (!id) rejectRelationship("invalid_identifier");
      if (triggers.has(id)) rejectRelationship("duplicate_edge");
      triggers.set(id, trigger);
    }
  }
  return triggers;
}

export function checkSecurityRelationships(
  transaction: OcfTransaction,
  policy: TransactionPolicy,
  lookup: SecurityRelationships,
) {
  if (!policy.subject) return;
  const id = textField(transaction, "security_id");
  const sourceIds =
    id === undefined ? textList(transaction, "security_ids") : [id];
  const sources = new Set<OcfIssuance>();
  for (const sourceId of sourceIds) {
    const source = lookup.securityById(sourceId);
    const validKind =
      source.kind === policy.subject ||
      (policy.subject === "vesting" && source.kind !== "convertible") ||
      (policy.subject === "pool_return" &&
        (source.kind === "stock" || source.kind === "compensation"));
    if (!validKind) rejectRelationship("wrong_reference_type");
    if (sources.has(source.issuance)) rejectRelationship("duplicate_edge");
    sources.add(source.issuance);
    lookup.depend(transaction, source.issuance);
  }
  const source = sources.values().next().value;
  if (!source) rejectRelationship("inconsistent_edge");

  const type = transaction.object_type;
  if (type === "TX_VESTING_START" || type === "TX_VESTING_EVENT") {
    lookup.vestingEvent(transaction, source);
  }

  const sourceClass = textField(source, "stock_class_id");
  const stockConversion = type === "TX_STOCK_CONVERSION";
  const conversionTargets = stockConversion
    ? lookup.stockConversionTargets(sourceClass!)
    : undefined;
  let targetClass = stockConversion ? undefined : sourceClass;
  const triggerId = textField(transaction, "trigger_id");
  if (triggerId !== undefined) {
    const trigger = lookup.triggerById(source, triggerId);
    if (!trigger) rejectRelationship("missing_reference");
    const right = recordField(trigger, "conversion_right")!;
    targetClass =
      right.converts_to_future_round === true
        ? undefined
        : textField(right, "converts_to_stock_class_id");
  }
  const splitId = textField(transaction, "split_transaction_id");
  if (splitId !== undefined) {
    const split = lookup.objectById(
      splitId,
      "TX_STOCK_CLASS_SPLIT",
    ) as OcfTransaction;
    if (textField(split, "stock_class_id") !== targetClass)
      rejectRelationship("inconsistent_edge");
    lookup.depend(transaction, split);
  }

  const resultId = textField(transaction, "resulting_security_id");
  const resultIds =
    resultId === undefined
      ? textList(transaction, "resulting_security_ids")
      : [resultId];
  if (policy.result && resultIds.length === 0)
    rejectRelationship("inconsistent_edge");

  const settlement =
    textField(transaction, "settlement_date") ?? transaction.date;
  if (settlement < transaction.date) rejectRelationship("invalid_date_order");

  const keepsHolder = !type.endsWith("_TRANSFER");
  for (const childId of resultIds) {
    const child = lookup.securityById(childId);
    if (child.kind !== policy.result)
      rejectRelationship("wrong_reference_type");
    verifyResult(child, settlement, keepsHolder);
  }

  const balanceId = textField(transaction, "balance_security_id");
  if (balanceId !== undefined) {
    const balance = lookup.securityById(balanceId);
    if (balance.kind !== policy.subject)
      rejectRelationship("wrong_reference_type");
    verifyResult(balance, transaction.date, true, true);
  }

  function verifyResult(
    { issuance: child, kind }: IssuedSecurity,
    date: string,
    sameHolder: boolean,
    balance = false,
  ) {
    if (sources.has(child)) rejectRelationship("cyclic_relationship");
    if (child.date !== date) rejectRelationship("invalid_date_order");

    const childClass = textField(child, "stock_class_id");
    if (!balance && conversionTargets && !conversionTargets.has(childClass!))
      rejectRelationship("inconsistent_edge");
    for (const parent of sources) {
      const expectedClass =
        balance || type === "TX_STOCK_CONSOLIDATION"
          ? textField(parent, "stock_class_id")
          : targetClass;
      if (
        (sameHolder && child.stakeholder_id !== parent.stakeholder_id) ||
        // Award successors compare effective classes after plan inheritance.
        (kind !== "compensation" &&
          expectedClass !== undefined &&
          childClass !== expectedClass)
      ) {
        rejectRelationship("inconsistent_edge");
      }
    }
    lookup.claimResult(child, transaction);
    lookup.depend(child, transaction);
  }
}

export function stockConversionTargets(stockClass: OcfRecord) {
  const rights = recordList(stockClass, "conversion_rights");
  if (rights.some((right) => right.converts_to_future_round === true)) return;

  const targets = new Set<string>();
  for (const right of rights) {
    const target = textField(right, "converts_to_stock_class_id");
    if (target !== undefined) targets.add(target);
  }
  if (targets.size > 0) return targets;
}

// A result's parent precedes all operations on the result in replay order.
export function checkStockPlanRelationships(
  ordered: readonly OcfTransaction[],
  securityById: SecurityRelationships["securityById"],
  planClasses: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const inheritedPlans = new Map<OcfIssuance, string>();
  for (const transaction of ordered) {
    const policy = transactionPolicies[transaction.object_type]!;
    if (policy.issuance) {
      const issuance = transaction as OcfIssuance;
      verifyPlanClass(issuance, effectivePlan(issuance));
    }

    const balanceId = textField(transaction, "balance_security_id");
    const isReturn = transaction.object_type === "TX_STOCK_PLAN_RETURN_TO_POOL";
    const carriesAwardPlan =
      policy.subject === "compensation" && policy.result !== undefined;
    if (balanceId === undefined && !isReturn && !carriesAwardPlan) continue;

    const source = securityById(textField(transaction, "security_id")!);
    const plan = effectivePlan(source.issuance);
    if (isReturn && source.kind === "compensation" && plan === undefined)
      rejectRelationship("wrong_reference_type");
    if (carriesAwardPlan) {
      for (const id of textList(transaction, "resulting_security_ids"))
        checkSuccessor(source.issuance, securityById(id), plan);
    }
    if (balanceId !== undefined)
      checkSuccessor(source.issuance, securityById(balanceId), plan);
  }

  function checkSuccessor(
    source: OcfIssuance,
    { issuance: result, kind }: IssuedSecurity,
    plan: string | undefined,
  ) {
    const explicitPlan = textField(result, "stock_plan_id");
    if (explicitPlan !== undefined && explicitPlan !== plan)
      rejectRelationship("inconsistent_edge");
    if (
      kind === "compensation" &&
      effectiveAwardClass(source, plan) !== effectiveAwardClass(result, plan)
    )
      rejectRelationship("inconsistent_edge");
    if (plan !== undefined && explicitPlan === undefined)
      inheritedPlans.set(result, plan);
  }

  function effectivePlan(issuance: OcfIssuance): string | undefined {
    return textField(issuance, "stock_plan_id") ?? inheritedPlans.get(issuance);
  }

  function effectiveAwardClass(
    issuance: OcfIssuance,
    plan: string | undefined,
  ): string | undefined {
    const explicitClass = textField(issuance, "stock_class_id");
    if (explicitClass !== undefined || plan === undefined) return explicitClass;

    const classes = planClasses.get(plan);
    if (classes?.size === 1) return classes.values().next().value;
  }

  function verifyPlanClass(issuance: OcfIssuance, plan: string | undefined) {
    const stockClass = textField(issuance, "stock_class_id");
    if (
      plan !== undefined &&
      stockClass !== undefined &&
      !planClasses.get(plan)?.has(stockClass)
    )
      rejectRelationship("inconsistent_edge");
  }
}
