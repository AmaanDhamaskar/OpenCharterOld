import { ExactValue } from "./exact-value.ts";
import type { buildOcfIndex } from "./ocf/reference-index.ts";
import { compareText, orderByDependencies } from "./ocf/replay-order.ts";
import {
  addDependency,
  recordField,
  textField,
  textList,
} from "./ocf/relationship-types.ts";
import type {
  JsonFields,
  OcfIssuance,
  OcfRecord,
  OcfTransaction,
} from "./ocf/relationship-types.ts";
import { indexVestingReferences } from "./ocf/vesting-references.ts";
import {
  allocateInstallments,
  isVestingAllocation,
  roundVestingTotal,
} from "./vesting-condition-allocation.ts";
import type { VestingAllocation } from "./vesting-condition-allocation.ts";
import {
  installmentDate,
  relativeCompletionBound,
  VESTING_START_DAY,
  vestingMonthDay,
} from "./vesting-condition-dates.ts";
import type {
  VestingDateBound,
  VestingPeriod,
} from "./vesting-condition-dates.ts";

type OcfSnapshot = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];
type VestingGraph = Extract<
  ReturnType<typeof indexVestingReferences>,
  { version: 1 }
>;

const zero = ExactValue.fromInteger(0n);
const maxInstallments = 10_000;
const maxDependencyVisits = 100_000;

const failureMessages = {
  missing_security: "The security is absent from the vesting snapshot.",
  missing_terms: "The security has no v1 vesting terms.",
  unsupported_terms: "Expected v1 vesting condition terms.",
  invalid_quantity:
    "A vesting quantity or portion is invalid for the allocation rule.",
  invalid_allocation: "The vesting allocation rule is unsupported.",
  invalid_frequency: "The vesting frequency or cliff installment is invalid.",
  invalid_date_order: "A vesting date precedes its issuance or prerequisite.",
  duplicate_event:
    "A vesting condition has more than one recorded transaction for this security.",
  unsupported_start_anchor:
    "A start-day schedule requires one preceding vesting start condition.",
  ambiguous_remainder:
    "A remainder condition must be ordered relative to every other paying condition.",
  overallocated: "Vesting conditions allocate more than the issued quantity.",
  calculation_limit: "The vesting calculation exceeds its supported bounds.",
} as const;

type FailureCode = keyof typeof failureMessages;
type Failure = { ok: false; code: FailureCode; message: string };

class VestingConditionError extends Error {
  readonly code: FailureCode;
  constructor(code: FailureCode) {
    super(failureMessages[code]);
    this.code = code;
  }
}

function reject(code: FailureCode): never {
  throw new VestingConditionError(code);
}

export interface VestingConditionTranche {
  readonly conditionId: string;
  readonly date: string;
  readonly quantity: ExactValue;
  readonly recordId?: string;
}

export interface UnresolvedVestingCondition {
  readonly conditionId: string;
  readonly reason: "missing_record" | "unresolved_prerequisite";
  readonly quantity: ExactValue;
  readonly recordId?: string;
}

export interface VestingConditionResolution {
  readonly securityId: string;
  readonly issuanceId: string;
  readonly issuanceDate: string;
  readonly termsId: string;
  readonly grantQuantity: ExactValue;
  readonly tranches: readonly VestingConditionTranche[];
  readonly unresolved: readonly UnresolvedVestingCondition[];
  readonly unallocatedQuantity: ExactValue;
}

type Amount = {
  readonly kind: "quantity" | "portion" | "remainder";
  readonly value: ExactValue;
};

type Condition = {
  readonly id: string;
  readonly amount: Amount;
  readonly period?: VestingPeriod;
  readonly record?: OcfTransaction;
  readonly anchor?: JsonFields;
};

type InstallmentRange = {
  readonly condition: Condition;
  readonly first: number;
  readonly last: number;
};
type DatedInstallment = InstallmentRange & {
  readonly date: string;
  readonly rank: number;
};
type UnresolvedInstallment = InstallmentRange & {
  readonly reason: UnresolvedVestingCondition["reason"];
};
type Installment = DatedInstallment | UnresolvedInstallment;

type ConditionTiming = {
  readonly bound: VestingDateBound;
  readonly completion?: DatedInstallment;
};

function readAmount(fields: JsonFields): Amount {
  const portion = recordField(fields, "portion");
  if (!portion) {
    const value = ExactValue.fromDecimal(textField(fields, "quantity")!);
    if (value.compare(zero) < 0) reject("invalid_quantity");
    return { kind: "quantity", value };
  }
  const numerator = ExactValue.fromDecimal(textField(portion, "numerator")!);
  const denominator = ExactValue.fromDecimal(
    textField(portion, "denominator")!,
  );
  if (
    numerator.compare(zero) < 0 ||
    denominator.compare(zero) <= 0 ||
    numerator.compare(denominator) > 0
  ) {
    reject("invalid_quantity");
  }
  return {
    kind: portion.remainder === true ? "remainder" : "portion",
    value: numerator.divide(denominator),
  };
}

function recordedConditions(snapshot: OcfSnapshot, securityId: string) {
  const recorded = new Map<string, OcfTransaction>();
  for (const tx of snapshot.transactions) {
    if (
      tx.security_id !== securityId ||
      (tx.object_type !== "TX_VESTING_START" &&
        tx.object_type !== "TX_VESTING_EVENT")
    ) {
      continue;
    }
    const id = textField(tx, "vesting_condition_id")!;
    if (recorded.has(id)) reject("duplicate_event");
    recorded.set(id, tx);
  }
  return recorded;
}

function preferredConditionOrder(graph: VestingGraph) {
  const byId = [...graph.conditions].sort(([left], [right]) =>
    compareText(left, right),
  );
  const roots = byId.filter(([, fields]) => !graph.prerequisites.has(fields));
  const visited = new Set<JsonFields>();
  const preferred: JsonFields[] = [];
  for (const [id] of [...roots, ...byId]) {
    const pending = [id];
    while (pending.length > 0) {
      const fields = graph.conditions.get(pending.pop()!)!;
      if (visited.has(fields)) continue;
      visited.add(fields);
      preferred.push(fields);
      const next = textList(fields, "next_condition_ids");
      for (let index = next.length - 1; index >= 0; index--)
        pending.push(next[index]);
    }
  }
  return preferred;
}

function readConditions(
  graph: VestingGraph,
  recorded: ReadonlyMap<string, OcfTransaction>,
  allocation: VestingAllocation,
) {
  const conditions = new Map<JsonFields, Condition>();
  let installmentCount = 0;
  for (const [id, fields] of graph.conditions) {
    const trigger = recordField(fields, "trigger")!;
    // T15 validated the period's shape, enum fields and the anchor reference.
    const period = recordField(trigger, "period") as unknown as
      VestingPeriod | undefined;
    if (
      period &&
      (!Number.isSafeInteger(period.length) ||
        !Number.isSafeInteger(period.occurrences) ||
        (period.length === 0 && period.occurrences > 1) ||
        (period.cliff_installment ?? 0) > period.occurrences)
    ) {
      reject("invalid_frequency");
    }
    if (period) {
      const maxDuration = period.type === "DAYS" ? 3_652_424 : 119_999;
      if (period.length * period.occurrences > maxDuration)
        reject("calculation_limit");
    }
    installmentCount += period?.occurrences ?? 1;
    if (installmentCount > maxInstallments) reject("calculation_limit");
    const anchorId = textField(trigger, "relative_to_condition_id");
    const amount = readAmount(fields);
    if (
      allocation !== "FRACTIONAL" &&
      amount.kind === "quantity" &&
      amount.value.denominator !== 1n
    ) {
      reject("invalid_quantity");
    }
    conditions.set(fields, {
      id,
      amount,
      period,
      record: recorded.get(id),
      anchor:
        anchorId === undefined ? undefined : graph.conditions.get(anchorId),
    });
  }
  return conditions;
}

function checkScheduleDependencies(
  graph: VestingGraph,
  conditions: ReadonlyMap<JsonFields, Condition>,
): JsonFields | undefined {
  const starts = graph.ordered.filter(
    (fields) =>
      textField(recordField(fields, "trigger")!, "type") ===
      "VESTING_START_DATE",
  );
  const start = starts.length === 1 ? starts[0] : undefined;
  const children = new Map<JsonFields, JsonFields[]>();
  for (const [fields, parents] of graph.prerequisites) {
    for (const parent of parents) {
      const next = children.get(parent);
      if (next) next.push(fields);
      else children.set(parent, [fields]);
    }
  }

  let dependencyVisits = 0;
  function reachable(
    fields: JsonFields,
    edges: ReadonlyMap<JsonFields, Iterable<JsonFields>>,
  ) {
    const visited = new Set<JsonFields>([fields]);
    const pending = [fields];
    while (pending.length > 0) {
      for (const next of edges.get(pending.pop()!) ?? []) {
        if (++dependencyVisits > maxDependencyVisits)
          reject("calculation_limit");
        if (visited.has(next)) continue;
        visited.add(next);
        pending.push(next);
      }
    }
    return visited;
  }

  const startDescendants = start && reachable(start, children);
  const paying = [...conditions.values()].filter(
    ({ amount }) => amount.value.compare(zero) > 0,
  ).length;
  for (const [fields, condition] of conditions) {
    if (
      condition.period?.day_of_month === VESTING_START_DAY &&
      !startDescendants?.has(fields)
    ) {
      reject("unsupported_start_anchor");
    }
    if (
      condition.amount.kind !== "remainder" ||
      condition.amount.value.compare(zero) === 0
    )
      continue;

    const related = reachable(fields, graph.prerequisites);
    for (const descendant of reachable(fields, children))
      related.add(descendant);
    let relatedPaying = 0;
    for (const relative of related) {
      if (conditions.get(relative)!.amount.value.compare(zero) > 0)
        relatedPaying++;
    }
    if (relatedPaying !== paying) reject("ambiguous_remainder");
  }
  return start;
}

function orderDatedInstallments(
  preferred: readonly JsonFields[],
  dated: readonly DatedInstallment[],
  byCondition: ReadonlyMap<string, readonly DatedInstallment[]>,
  required: ReadonlyMap<DatedInstallment, ReadonlySet<DatedInstallment>>,
) {
  const priorities = new Map<DatedInstallment, Set<DatedInstallment>>();
  let visits = 0;
  function visit() {
    if (++visits > maxDependencyVisits) reject("calculation_limit");
  }

  for (const parent of preferred) {
    const previousOnDate = new Map<string, DatedInstallment>();
    for (const child of textList(parent, "next_condition_ids")) {
      for (const item of byCondition.get(child) ?? []) {
        visit();
        const previous = previousOnDate.get(item.date);
        if (previous) addDependency(priorities, previous, item);
        previousOnDate.set(item.date, item);
      }
    }
  }

  const ordered: DatedInstallment[] = [];
  for (let first = 0; first < dated.length;) {
    let end = first + 1;
    while (dated[end]?.date === dated[first].date) end++;
    ordered.push(
      ...orderVestingDay(dated.slice(first, end), priorities, required, visit),
    );
    first = end;
  }
  return ordered;
}

function orderVestingDay(
  items: readonly DatedInstallment[],
  priorities: ReadonlyMap<DatedInstallment, ReadonlySet<DatedInstallment>>,
  required: ReadonlyMap<DatedInstallment, ReadonlySet<DatedInstallment>>,
  visit: () => void,
) {
  if (items.length === 1) return items;
  function copyPrerequisites() {
    const dependencies = new Map<DatedInstallment, Set<DatedInstallment>>();
    for (const item of items) {
      const parents = required.get(item);
      if (parents) dependencies.set(item, new Set(parents));
    }
    return dependencies;
  }

  const combined = copyPrerequisites();
  for (const earlier of items)
    for (const later of priorities.get(earlier) ?? [])
      addDependency(combined, later, earlier);
  const ordered = orderByDependencies(items, combined);
  if (ordered) return ordered;

  // A real prerequisite wins over a preference that would close a cycle.
  // Visit preferences in prerequisite order to break conflicting list ties.
  const dependencies = copyPrerequisites();
  const prerequisiteOrder = orderByDependencies(items, dependencies)!;

  function dependsOn(earlier: DatedInstallment, later: DatedInstallment) {
    const visited = new Set([earlier]);
    const pending = [earlier];
    while (pending.length > 0) {
      for (const parent of dependencies.get(pending.pop()!) ?? []) {
        visit();
        if (parent === later) return true;
        if (visited.has(parent)) continue;
        visited.add(parent);
        pending.push(parent);
      }
    }
    return false;
  }

  for (const earlier of prerequisiteOrder) {
    for (const later of priorities.get(earlier) ?? []) {
      if (!dependsOn(earlier, later))
        addDependency(dependencies, later, earlier);
    }
  }
  return orderByDependencies(items, dependencies)!;
}

function scheduleInstallments(
  issuance: OcfIssuance,
  graph: VestingGraph,
  conditions: ReadonlyMap<JsonFields, Condition>,
  start: JsonFields | undefined,
) {
  const dated: DatedInstallment[] = [];
  const unresolved: UnresolvedInstallment[] = [];
  const timing = new Map<JsonFields, ConditionTiming>();
  const byCondition = new Map<string, DatedInstallment[]>();
  const sameDayPrerequisites = new Map<
    DatedInstallment,
    Set<DatedInstallment>
  >();
  const preferred = preferredConditionOrder(graph);
  const evaluation = orderByDependencies(preferred, graph.prerequisites)!;
  const ranks = new Map(preferred.map((fields, rank) => [fields, rank]));
  for (const fields of evaluation) {
    const condition = conditions.get(fields)!;
    const rank = ranks.get(fields)!;
    const trigger = recordField(fields, "trigger")!;
    const parents = graph.prerequisites.get(fields) ?? [];
    let prerequisiteDate = issuance.date;
    let blocked = false;
    for (const parent of parents) {
      const { bound, completion } = timing.get(parent)!;
      if (!completion) blocked = true;
      if (bound.earliest > prerequisiteDate) prerequisiteDate = bound.earliest;
    }
    const recordDate = condition.record?.date;
    const absoluteDate = textField(trigger, "date");
    const fixedDate = recordDate ?? absoluteDate;
    if (fixedDate !== undefined && fixedDate < prerequisiteDate)
      reject("invalid_date_order");

    const { period, anchor } = condition;
    const occurrences = period?.occurrences ?? 1;
    const anchorBound = anchor && timing.get(anchor)!.bound;
    const startBound =
      period?.day_of_month === VESTING_START_DAY
        ? timing.get(start!)!.bound
        : undefined;
    if (blocked || (!period && fixedDate === undefined)) {
      const bound = period
        ? relativeCompletionBound(
            anchorBound!,
            period,
            prerequisiteDate,
            startBound,
          )
        : { earliest: fixedDate ?? prerequisiteDate, exact: fixedDate };
      if (typeof bound === "string") reject(bound);
      timing.set(fields, { bound });
      unresolved.push({
        condition,
        first: 1,
        last: occurrences,
        reason: blocked ? "unresolved_prerequisite" : "missing_record",
      });
      continue;
    }
    const monthDay = period && vestingMonthDay(period, startBound?.exact);
    const items: DatedInstallment[] = [];
    byCondition.set(condition.id, items);
    let first = 1;
    for (
      let last = Math.max(1, period?.cliff_installment ?? 0);
      last <= occurrences;
      last++
    ) {
      const date = period
        ? installmentDate(anchorBound!.exact!, period, last, monthDay)
        : fixedDate;
      if (date === undefined) reject("calculation_limit");
      if (date < prerequisiteDate) reject("invalid_date_order");
      const item = { condition, rank, first, last, date };
      dated.push(item);
      items.push(item);
      if (first === 1) {
        // Earlier dates have already satisfied their prerequisites by allocation.
        for (const parent of parents) {
          const completion = timing.get(parent)!.completion!;
          if (completion.date === date)
            addDependency(sameDayPrerequisites, item, completion);
        }
      }
      first = last + 1;
      if (last === occurrences)
        timing.set(fields, {
          bound: { earliest: date, exact: date },
          completion: item,
        });
    }
  }

  dated.sort(
    (left, right) =>
      compareText(left.date, right.date) || left.rank - right.rank,
  );
  return [
    ...orderDatedInstallments(
      preferred,
      dated,
      byCondition,
      sameDayPrerequisites,
    ),
    ...unresolved,
  ];
}

function allocate(
  allocation: VestingAllocation,
  grantQuantity: ExactValue,
  installments: readonly Installment[],
) {
  const tranches: VestingConditionTranche[] = [];
  const unresolved: UnresolvedVestingCondition[] = [];
  const conditionQuantities = new Map<Condition, ExactValue>();
  let exactTotal = zero;
  let allocatedTotal = zero;
  for (const item of installments) {
    const { condition, first, last } = item;
    let conditionQuantity = conditionQuantities.get(condition);
    if (!conditionQuantity) {
      const { kind, value } = condition.amount;
      if (kind === "remainder" && value.compare(zero) > 0)
        exactTotal = allocatedTotal;
      const basis =
        kind === "remainder"
          ? grantQuantity.subtract(allocatedTotal)
          : grantQuantity;
      conditionQuantity = kind === "quantity" ? value : basis.multiply(value);
      if (
        allocation !== "FRACTIONAL" &&
        allocation !== "CUMULATIVE_ROUNDING" &&
        allocation !== "CUMULATIVE_ROUND_DOWN" &&
        conditionQuantity.denominator !== 1n
      ) {
        reject("invalid_quantity");
      }
      conditionQuantities.set(condition, conditionQuantity);
    }

    const occurrences = condition.period?.occurrences ?? 1;
    exactTotal = exactTotal.add(
      allocateInstallments(
        allocation,
        conditionQuantity,
        occurrences,
        first,
        last,
      ),
    );
    if (exactTotal.compare(grantQuantity) > 0) reject("overallocated");
    const roundedTotal = roundVestingTotal(allocation, exactTotal);
    const quantity = roundedTotal.subtract(allocatedTotal);
    const trace = {
      conditionId: condition.id,
      quantity,
      ...(condition.record ? { recordId: condition.record.id } : {}),
    };
    if ("date" in item) tranches.push({ ...trace, date: item.date });
    else unresolved.push({ ...trace, reason: item.reason });
    allocatedTotal = roundedTotal;
  }
  return {
    tranches,
    unresolved,
    unallocatedQuantity: grantQuantity.subtract(allocatedTotal),
  };
}

function resolve(
  snapshot: OcfSnapshot,
  issuance: OcfIssuance,
  terms: OcfRecord,
): VestingConditionResolution {
  const graph = indexVestingReferences(terms);
  if (graph.version !== 1) reject("unsupported_terms");
  const allocation = textField(terms, "allocation_type");
  if (!isVestingAllocation(allocation)) reject("invalid_allocation");
  const quantity = textField(issuance, "quantity");
  if (quantity === undefined) reject("invalid_quantity");
  const grantQuantity = ExactValue.fromDecimal(quantity);
  if (
    grantQuantity.compare(zero) <= 0 ||
    (allocation !== "FRACTIONAL" && grantQuantity.denominator !== 1n)
  ) {
    reject("invalid_quantity");
  }
  const conditions = readConditions(
    graph,
    recordedConditions(snapshot, issuance.security_id),
    allocation,
  );
  const start = checkScheduleDependencies(graph, conditions);
  const installments = scheduleInstallments(issuance, graph, conditions, start);
  return {
    securityId: issuance.security_id,
    issuanceId: issuance.id,
    issuanceDate: issuance.date,
    termsId: terms.id,
    grantQuantity,
    ...allocate(allocation, grantQuantity, installments),
  };
}

/** Resolve a single security using a validated, cutoff-scoped T15 snapshot. */
export function resolveVestingConditions(
  snapshot: OcfSnapshot,
  securityId: string,
): { ok: true; value: VestingConditionResolution } | Failure {
  try {
    const security = snapshot.securityById(securityId);
    if (!security) reject("missing_security");
    const { issuance } = security;
    const termsId = textField(issuance, "vesting_terms_id");
    if (textField(issuance, "vesting_template_id") !== undefined)
      reject("unsupported_terms");
    const terms =
      termsId === undefined ? undefined : snapshot.objectById(termsId);
    if (!terms) reject("missing_terms");
    return { ok: true, value: resolve(snapshot, issuance, terms) };
  } catch (error) {
    if (error instanceof VestingConditionError) {
      return { ok: false, code: error.code, message: error.message };
    }
    if (error instanceof RangeError) {
      return {
        ok: false,
        code: "calculation_limit",
        message: failureMessages.calculation_limit,
      };
    }
    throw error;
  }
}
