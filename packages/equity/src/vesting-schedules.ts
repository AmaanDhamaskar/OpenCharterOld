import { ExactValue } from "./exact-value.ts";
import type { buildOcfIndex } from "./ocf/reference-index.ts";
import {
  recordField,
  recordList,
  textField,
  textList,
} from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";
import { replayVesting } from "./vesting-replay.ts";
import type { VestingReplay, VestingTermination } from "./vesting-replay.ts";

type Snapshot = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];

export type VestingFailure = Extract<
  ReturnType<typeof replayVesting>,
  { ok: false }
>;

const zero = ExactValue.fromInteger(0n);
const MAX_SCHEDULE_WORK = 12_000_000;
const MAX_SCHEDULE_SLOTS = 150_000;
const MAX_SHARE_SCALE = 10;
// Each T64 traversal can visit one more entry when it rejects at its limit.
const LEGACY_TRAVERSAL_LIMIT = 100_001;

export class VestingScheduleError extends Error {
  readonly failure: VestingFailure;

  constructor(failure: VestingFailure) {
    super(failure.message);
    this.failure = failure;
  }
}

function upperBound<T>(
  items: readonly T[],
  date: string,
  dateOf: (item: T) => string,
) {
  let start = 0;
  let end = items.length;
  while (start < end) {
    const middle = start + Math.floor((end - start) / 2);
    if (dateOf(items[middle]) <= date) start = middle + 1;
    else end = middle;
  }
  return start;
}

function legacyScheduleCost(snapshot: Snapshot, termsId: string) {
  const conditions = recordList(
    snapshot.objectById(termsId)!,
    "vesting_conditions",
  );
  let slots = 0;
  let nextEdges = 0;
  let anchorEdges = 0;
  let starts = 0;
  let remainders = 0;
  let maxOccurrences = 1;
  let maxChildren = 0;
  let hasPeriod = false;
  for (const condition of conditions) {
    const trigger = recordField(condition, "trigger")!;
    const period = recordField(trigger, "period");
    const occurrences = Number(period?.occurrences ?? 1);
    const children = textList(condition, "next_condition_ids").length;
    slots += 1 + Number(period?.occurrences ?? 0);
    nextEdges += children;
    anchorEdges += Number(trigger.relative_to_condition_id !== undefined);
    starts += Number(trigger.type === "VESTING_START_DATE");
    remainders += Number(recordField(condition, "portion")?.remainder === true);
    maxOccurrences = Math.max(maxOccurrences, occurrences);
    maxChildren = Math.max(maxChildren, children);
    hasPeriod ||= period !== undefined;
  }

  const edges = nextEdges + anchorEdges;
  const expansion = 1 + slots + edges;
  const searches = Number(starts === 1) + 2 * remainders;
  const ancestryEdges = Math.min(LEGACY_TRAVERSAL_LIMIT, edges * searches);
  // Each search visits its root and at most one new node per edge. A remainder
  // also merges descendants and scans the union of ancestors and descendants.
  const ancestry = 4 * ancestryEdges + searches + 2 * remainders;
  // Fixed and unresolved dates propagate once in each direction, followed by
  // a confirmation pass each way. Relative periods can hit T64's visit cap
  // and can initialize the ranges for up to 31 possible start days.
  const ranges = hasPeriod
    ? 2 * LEGACY_TRAVERSAL_LIMIT + 31 * conditions.length
    : 4 * (conditions.length + edges);
  // Each child can have at most one installment on a date. Conflicts can
  // group dependencies in both directions and search for a cycle per pair.
  const siblingEntries = nextEdges * maxOccurrences;
  const pairs = siblingEntries * Math.max(0, maxChildren - 1);
  const orderingVisits = Math.min(
    LEGACY_TRAVERSAL_LIMIT,
    pairs === 0
      ? siblingEntries
      : 2 * siblingEntries +
          2 * (edges + siblingEntries) +
          pairs * (1 + edges + pairs),
  );
  // The same-day topological passes can also revisit the combined dependency
  // and preference edges introduced by the bounded work above.
  const ordering =
    pairs === 0 ? 3 * edges + orderingVisits : 8 * (edges + orderingVisits);
  // Indexing, dependency ordering and installment construction each make
  // linear passes over the graph or its expansion outside these traversals.
  const linearPasses = 12 * expansion;
  return {
    expansion,
    work: linearPasses + ancestry + ranges + ordering,
  };
}

function workPerSchedule(snapshot: Snapshot, grant: OcfIssuance) {
  const rows = recordList(grant, "vestings").length;
  const templateId = textField(grant, "vesting_template_id");
  if (templateId !== undefined) {
    const statements = recordList(
      snapshot.objectById(templateId)!,
      "statements",
    );
    const slots = statements.reduce((sum, statement) => {
      const schedule = recordField(statement, "schedule");
      return (
        sum +
        (schedule ? Number(schedule.occurrences) + Number(!!schedule.cliff) : 1)
      );
    }, 0);
    const contingent =
      textField(grant, "vesting_start_date") === "9999-12-31" &&
      statements.some((statement) => statement.schedule !== undefined);
    const expansion = 1 + rows + slots;
    return { expansion, work: expansion + (contingent ? 1_000_000 : 0) };
  }
  const termsId = textField(grant, "vesting_terms_id");
  if (termsId === undefined || rows > 0)
    return { expansion: 1 + rows, work: 1 + rows };
  return legacyScheduleCost(snapshot, termsId);
}

function minimumShareScale(
  grant: OcfIssuance,
  evidence: readonly OcfTransaction[],
) {
  let scale = 0;
  let quantumDenominator = 1n;
  function include(amount: string) {
    const { denominator } = ExactValue.fromDecimal(amount);
    // T18 rejects amounts beyond its precision limit. The reduced denominator
    // ignores trailing zeros and preserves whole-share rounding when possible.
    while (scale < MAX_SHARE_SCALE && quantumDenominator % denominator !== 0n) {
      scale++;
      quantumDenominator *= 10n;
    }
  }
  for (const row of recordList(grant, "vestings"))
    include(textField(row, "amount")!);
  for (const transaction of evidence) {
    if (transaction.object_type === "TX_VESTING_ACCELERATION")
      include(textField(transaction, "quantity")!);
  }
  return scale;
}

export function makeVestingSchedules(
  snapshot: Snapshot,
  terminations: ReadonlyMap<string, VestingTermination>,
  byGrant: ReadonlyMap<string, readonly OcfTransaction[]>,
  rejectLimit: (sourceId: string) => never,
  stockAccelerationAmounts?: ReadonlyMap<string, ExactValue | null>,
) {
  type Projection = { schedule: VestingReplay; through: readonly ExactValue[] };
  const lastByGrant = new Map<
    string,
    {
      visible: number;
      terminated: boolean;
      unitCost: ReturnType<typeof workPerSchedule>;
      projection: Projection;
    }
  >();
  let work = 0;
  let slots = 0;
  return (grant: OcfIssuance, date: string) => {
    const id = grant.security_id;
    const termination = terminations.get(id);
    const terminated = termination !== undefined && termination.date <= date;
    const transactions = byGrant.get(id) ?? [];
    const visible = upperBound(
      transactions,
      date,
      (transaction) => transaction.date,
    );
    const previous = lastByGrant.get(id);
    if (previous?.visible === visible && previous.terminated === terminated)
      return previous.projection;

    const unitCost = previous?.unitCost ?? workPerSchedule(snapshot, grant);
    // T18 can rebuild up to eight earlier schedules when acceleration precedes later evidence.
    const evidence = transactions.slice(0, visible);
    const resolves = evidence.some(
      ({ object_type }) => object_type === "TX_VESTING_ACCELERATION",
    )
      ? Math.min(9, visible)
      : 1;
    const hasMaterializedTemplate =
      textField(grant, "vesting_template_id") !== undefined &&
      recordList(grant, "vestings").length > 0;
    let shareScale: number | undefined;
    let result: ReturnType<typeof replayVesting>;
    for (;;) {
      work += resolves * (unitCost.work + visible);
      slots += resolves * (unitCost.expansion + visible);
      if (work > MAX_SCHEDULE_WORK || slots > MAX_SCHEDULE_SLOTS)
        rejectLimit(grant.id);

      shareScale ??= minimumShareScale(grant, evidence);
      result = replayVesting(
        { ...snapshot, asOf: date, transactions: evidence },
        id,
        { shareScale, termination, stockAccelerationAmounts },
      );
      if (result.ok) break;
      // The same rounded tranches determine row coverage and whether dated
      // donors can fund and reconcile the recorded accelerations.
      const roundingDependent =
        result.code === "materialization_mismatch" ||
        result.code === "unsupported_pending_materialization" ||
        result.code === "over_acceleration" ||
        result.code === "changed_acceleration_basis";
      if (
        !hasMaterializedTemplate ||
        !roundingDependent ||
        shareScale === MAX_SHARE_SCALE
      )
        throw new VestingScheduleError(result);
      shareScale++;
    }
    let total = zero;
    const through = result.value.tranches.map(({ quantity }) => {
      total = total.add(quantity);
      return total;
    });
    const projection = { schedule: result.value, through };
    lastByGrant.set(id, {
      visible,
      terminated,
      unitCost,
      projection,
    });
    return projection;
  };
}

export type Schedules = ReturnType<typeof makeVestingSchedules>;

export function grossAt(projection: ReturnType<Schedules>, date: string) {
  const count = upperBound(
    projection.schedule.tranches,
    date,
    (tranche) => tranche.date,
  );
  return projection.through[count - 1] ?? zero;
}
