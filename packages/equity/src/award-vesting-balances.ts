import { ExactValue } from "./exact-value.ts";
import type { replayInstruments } from "./instrument-replay.ts";
import { compareText } from "./ocf/replay-order.ts";
import {
  recordField,
  recordList,
  textField,
  textList,
} from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";
import { replayVesting } from "./vesting-replay.ts";
import type { VestingReplay, VestingTermination } from "./vesting-replay.ts";
import {
  advanceVestingStatementDay,
  formatVestingStatementDay,
  isVestingStatementDay,
  parseVestingStatementDay,
} from "./vesting-statement-dates.ts";
import type { VestingStatementPeriod } from "./vesting-statement-dates.ts";
import { resolveVestingTermination } from "./vesting-termination.ts";

type Instruments = Extract<
  ReturnType<typeof replayInstruments>,
  { ok: true }
>["value"];
type Award = Instruments["awards"]["outstanding"][number];
type Movement = Instruments["awards"]["movements"][number];
type SettlementMovement = Extract<Movement, { settlement: unknown }>;
type Snapshot = Instruments["stock"]["history"]["snapshot"];
type VestingFailure = Extract<ReturnType<typeof replayVesting>, { ok: false }>;

const zero = ExactValue.fromInteger(0n);
const MAX_SCHEDULE_WORK = 12_000_000;
const MAX_SCHEDULE_SLOTS = 150_000;
const MAX_SHARE_SCALE = 10;
// Each T64 traversal can visit one more entry when it rejects at its limit.
const LEGACY_TRAVERSAL_LIMIT = 100_001;

const messages = {
  invalid_termination:
    "Termination evidence is invalid for this original grant.",
  unsupported_termination_window:
    "Termination requires one applicable, bounded exercise window.",
  closed_exercise_window:
    "The exercise date is outside the award's exercise window.",
  insufficient_vested_award:
    "The movement exceeds the remaining vested award quantity.",
  unsupported_award_allocation:
    "The award schedule cannot be allocated to these successors.",
  unsupported_successor_vesting:
    "Successor vesting evidence requires an explicit allocation of the original schedule.",
  unsupported_stock_restriction_allocation:
    "The exercise does not identify how restricted shares are allocated to its stock results.",
  changed_restriction_basis:
    "Later evidence removes vesting used by an earlier exercise.",
  calculation_limit: "Award vesting exceeds the aggregate calculation bounds.",
} as const;

type Failure = {
  ok: false;
  code: keyof typeof messages;
  message: string;
  sourceId?: string;
};

class ReconciliationError extends Error {
  readonly failure: Failure | VestingFailure;

  constructor(failure: Failure | VestingFailure) {
    super(failure.message);
    this.failure = failure;
  }
}

function reject(code: keyof typeof messages, sourceId?: string): never {
  throw new ReconciliationError({
    ok: false,
    code,
    message: messages[code],
    sourceId,
  });
}

function minDate(left: string | undefined, right: string | undefined) {
  if (left === undefined) return right;
  if (right === undefined) return left;
  return left < right ? left : right;
}

function windowEnd(grant: OcfIssuance, termination: VestingTermination) {
  const windows = recordList(grant, "termination_exercise_windows").filter(
    (window) => textField(window, "reason") === termination.reason,
  );
  const [window] = windows;
  if (windows.length !== 1 || !window)
    reject("unsupported_termination_window", grant.id);
  const period = window.period as number;
  const end = advanceVestingStatementDay(
    parseVestingStatementDay(termination.date),
    period,
    textField(window, "period_type") as VestingStatementPeriod,
  );
  if (
    !Number.isSafeInteger(period) ||
    period < 0 ||
    !isVestingStatementDay(end)
  )
    reject("unsupported_termination_window", grant.id);
  return formatVestingStatementDay(end);
}

function makeExerciseEnd(
  terminations: ReadonlyMap<string, VestingTermination>,
  scheduleAt: Schedules,
) {
  const byGrant = new Map<string, string | null>();
  return (award: Award, date: string) => {
    const grant = award.originalIssuance;
    const id = grant.security_id;
    const termination = terminations.get(id);
    if (
      award.kind !== "option" ||
      !termination ||
      date < termination.date ||
      (award.expiresOn && award.expiresOn < termination.date)
    )
      return award.expiresOn;

    let cutoff = byGrant.get(id);
    if (cutoff === undefined) {
      // The first applicable movement or position includes rights not yet
      // consumed on or after termination. Later movements use the same window.
      const projection = scheduleAt(grant, termination.date);
      const remaining = vestedAt(projection, termination.date, award.quantity);
      cutoff =
        remaining.round(0, "floor") > 0n ? windowEnd(grant, termination) : null;
      byGrant.set(id, cutoff);
    }
    return minDate(award.expiresOn, cutoff ?? undefined);
  };
}

function terminationByGrant(
  snapshot: Snapshot,
  terminations: readonly VestingTermination[],
) {
  if (terminations.length > 10_000) reject("calculation_limit");
  const byGrant = new Map<string, VestingTermination>();
  for (const evidence of terminations) {
    const security = snapshot.securityById(evidence.securityId);
    if (!security && evidence.date > snapshot.asOf) continue;
    if (
      security?.kind !== "compensation" ||
      snapshot.resultParentBySecurityId(evidence.securityId) ||
      byGrant.has(evidence.securityId) ||
      !resolveVestingTermination(security.issuance, snapshot.asOf, evidence).ok
    )
      reject("invalid_termination", security?.issuance.id);
    byGrant.set(evidence.securityId, evidence);
  }
  return byGrant;
}

function vestingEvidence(snapshot: Snapshot) {
  const byGrant = new Map<string, OcfTransaction[]>();
  for (const transaction of snapshot.transactions) {
    const type = transaction.object_type;
    if (
      type !== "TX_VESTING_START" &&
      type !== "TX_VESTING_EVENT" &&
      type !== "TX_VESTING_ACCELERATION"
    )
      continue;
    const id = textField(transaction, "security_id")!;
    if (snapshot.securityById(id)?.kind !== "compensation") continue;
    if (snapshot.resultParentBySecurityId(id))
      reject("unsupported_successor_vesting", transaction.id);
    const evidence = byGrant.get(id);
    if (evidence) evidence.push(transaction);
    else byGrant.set(id, [transaction]);
  }
  return byGrant;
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

function makeSchedules(
  snapshot: Snapshot,
  terminations: ReadonlyMap<string, VestingTermination>,
  byGrant: ReadonlyMap<string, readonly OcfTransaction[]>,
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
        reject("calculation_limit", grant.id);

      shareScale ??= minimumShareScale(grant, evidence);
      result = replayVesting(
        { ...snapshot, asOf: date, transactions: evidence },
        id,
        { shareScale, termination },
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
        throw new ReconciliationError(result);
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

type Schedules = ReturnType<typeof makeSchedules>;

function grossAt(projection: ReturnType<Schedules>, date: string) {
  const count = upperBound(
    projection.schedule.tranches,
    date,
    (tranche) => tranche.date,
  );
  return projection.through[count - 1] ?? zero;
}

function limitQuantity(value: ExactValue, total: ExactValue) {
  if (value.compare(zero) < 0) return zero;
  return value.compare(total) < 0 ? value : total;
}

function vestedAt(
  projection: ReturnType<Schedules>,
  date: string,
  remaining: bigint,
) {
  const quantity = ExactValue.fromInteger(remaining);
  const used = projection.schedule.grantQuantity.subtract(quantity);
  return limitQuantity(grossAt(projection, date).subtract(used), quantity);
}

export interface AwardVestingPosition {
  readonly award: Award;
  readonly vestedQuantity: ExactValue;
  readonly unvestedQuantity: ExactValue;
  readonly stoppedQuantity: ExactValue;
  readonly exercisableQuantity: bigint;
  readonly releasableQuantity: bigint;
  readonly expiresOn: string | undefined;
  readonly termination: VestingTermination | undefined;
}

interface SettlementEvidence {
  readonly movement: SettlementMovement;
  readonly vestedQuantity: ExactValue;
  readonly earlyExercisedQuantity: ExactValue;
}

interface StockRestrictionEvidence {
  readonly exercise: SettlementEvidence;
  readonly issuance: OcfIssuance;
  readonly schedule: VestingReplay;
  readonly restrictedQuantity: ExactValue;
}

export interface AwardVestingBalances {
  readonly asOf: string;
  readonly outstanding: readonly AwardVestingPosition[];
  readonly expired: readonly AwardVestingPosition[];
  readonly settlements: readonly SettlementEvidence[];
  readonly stockRestrictions: readonly StockRestrictionEvidence[];
}

function settleAward(
  movement: SettlementMovement,
  available: ExactValue,
  terminated: boolean,
): SettlementEvidence {
  const amount = ExactValue.fromInteger(movement.quantity);
  const vestedQuantity = limitQuantity(available, amount);
  const earlyExercisedQuantity = amount.subtract(vestedQuantity);
  if (earlyExercisedQuantity.compare(zero) > 0) {
    if (
      terminated ||
      movement.kind !== "exercise" ||
      movement.source.issuance.early_exercisable !== true
    )
      reject("insufficient_vested_award", movement.transaction.id);
    const { settlement } = movement;
    if (settlement.kind !== "issued" || settlement.issuances.length !== 1)
      reject(
        "unsupported_stock_restriction_allocation",
        movement.transaction.id,
      );
  }
  return { movement, vestedQuantity, earlyExercisedQuantity };
}

function checkMovements(
  movements: Instruments["awards"]["movements"],
  scheduleAt: Schedules,
  exerciseEnd: ReturnType<typeof makeExerciseEnd>,
) {
  const settlements: SettlementEvidence[] = [];
  for (const movement of movements) {
    const {
      source,
      transaction: { date, id },
    } = movement;
    const grant = source.originalIssuance;
    const cancellation = movement.kind === "cancellation";
    const cutoff =
      !cancellation || movement.balance ? exerciseEnd(source, date) : undefined;
    if (!cancellation && cutoff && date > cutoff)
      reject("closed_exercise_window", id);
    if ("settlement" in movement) {
      const projection = scheduleAt(grant, date);
      const available = vestedAt(projection, date, source.quantity);
      settlements.push(
        settleAward(
          movement,
          available,
          projection.schedule.termination !== undefined,
        ),
      );
    } else if (
      movement.balance ||
      (movement.kind === "transfer" && movement.recipients.length !== 1)
    ) {
      const vestingDate = minDate(cutoff, date) ?? date;
      const projection = scheduleAt(grant, vestingDate);
      const available = vestedAt(projection, vestingDate, source.quantity);
      if (available.compare(ExactValue.fromInteger(source.quantity)) !== 0)
        reject("unsupported_award_allocation", id);
    }
  }
  return settlements;
}

function remainingPosition(
  award: Award,
  asOf: string,
  scheduleAt: Schedules,
  termination: VestingTermination | undefined,
  expiresOn: string | undefined,
): AwardVestingPosition {
  const grant = award.originalIssuance;
  const date = minDate(expiresOn, asOf) ?? asOf;
  const projection = scheduleAt(grant, date);
  const vestedQuantity = vestedAt(projection, date, award.quantity);
  const unvestedQuantity = ExactValue.fromInteger(award.quantity).subtract(
    vestedQuantity,
  );
  const effectiveTermination =
    termination && termination.date <= asOf ? termination : undefined;
  const stoppedQuantity = projection.schedule.termination
    ? unvestedQuantity
    : zero;
  const open = expiresOn === undefined || asOf <= expiresOn;
  const vestedWhole = vestedQuantity.round(0, "floor");
  return {
    award,
    vestedQuantity,
    unvestedQuantity,
    stoppedQuantity,
    exercisableQuantity:
      open && award.kind === "option"
        ? award.issuance.early_exercisable === true && !effectiveTermination
          ? award.quantity
          : vestedWhole
        : 0n,
    releasableQuantity: open && award.kind === "rsu" ? vestedWhole : 0n,
    expiresOn,
    termination: effectiveTermination,
  };
}

function restrictionsAt(
  settlements: readonly SettlementEvidence[],
  asOf: string,
  scheduleAt: Schedules,
) {
  const restrictions: StockRestrictionEvidence[] = [];
  for (const exercise of settlements) {
    if (exercise.earlyExercisedQuantity.compare(zero) === 0) continue;
    const { movement } = exercise;
    const { settlement, source } = movement;
    // settleAward requires a single issued lot for any early-exercised shares.
    if (settlement.kind !== "issued" || settlement.issuances.length !== 1)
      reject(
        "unsupported_stock_restriction_allocation",
        movement.transaction.id,
      );
    const projection = scheduleAt(source.originalIssuance, asOf);
    const amount = ExactValue.fromInteger(movement.quantity);
    const vested = limitQuantity(
      vestedAt(projection, asOf, source.quantity),
      amount,
    );
    const restrictedQuantity = amount.subtract(vested);
    if (restrictedQuantity.compare(exercise.earlyExercisedQuantity) > 0)
      reject("changed_restriction_basis", movement.transaction.id);
    const vestedQuantity = grossAt(projection, asOf);
    const unvestedQuantity =
      projection.schedule.grantQuantity.subtract(vestedQuantity);
    restrictions.push({
      exercise,
      issuance: settlement.issuances[0],
      schedule: {
        ...projection.schedule,
        asOf,
        vestedQuantity,
        unvestedQuantity,
        stoppedQuantity: projection.schedule.termination
          ? unvestedQuantity
          : zero,
      },
      restrictedQuantity,
    });
  }
  return restrictions;
}

/** Reconcile the instruments of one checked ledger revision at its civil cutoff. */
export function reconcileAwardVesting(
  instruments: Instruments,
  terminationEvidence: readonly VestingTermination[] = [],
): { ok: true; value: AwardVestingBalances } | Failure | VestingFailure {
  try {
    const {
      awards,
      stock: {
        history: { snapshot },
      },
    } = instruments;
    const { asOf } = snapshot;
    const terminations = terminationByGrant(snapshot, terminationEvidence);
    const evidence = vestingEvidence(snapshot);
    const scheduleAt = makeSchedules(snapshot, terminations, evidence);
    const exerciseEnd = makeExerciseEnd(terminations, scheduleAt);
    const settlements = checkMovements(
      awards.movements,
      scheduleAt,
      exerciseEnd,
    );
    const outstanding: AwardVestingPosition[] = [];
    const expired: AwardVestingPosition[] = [];
    const positions = [...awards.outstanding, ...awards.expired].sort(
      (left, right) =>
        compareText(left.issuance.security_id, right.issuance.security_id),
    );
    for (const award of positions) {
      const position = remainingPosition(
        award,
        asOf,
        scheduleAt,
        terminations.get(award.originalIssuance.security_id),
        exerciseEnd(award, asOf),
      );
      (position.expiresOn && asOf > position.expiresOn
        ? expired
        : outstanding
      ).push(position);
    }
    const stockRestrictions = restrictionsAt(settlements, asOf, scheduleAt);

    // Validate visible acceleration even on fully settled, cancelled or expired awards.
    for (const [id, transactions] of evidence) {
      if (
        transactions.some(
          ({ object_type }) => object_type === "TX_VESTING_ACCELERATION",
        )
      )
        scheduleAt(snapshot.securityById(id)!.issuance, asOf);
    }
    return {
      ok: true,
      value: { asOf, outstanding, expired, settlements, stockRestrictions },
    };
  } catch (error) {
    if (error instanceof ReconciliationError) return error.failure;
    if (error instanceof RangeError)
      return {
        ok: false,
        code: "calculation_limit",
        message: messages.calculation_limit,
      };
    throw error;
  }
}
