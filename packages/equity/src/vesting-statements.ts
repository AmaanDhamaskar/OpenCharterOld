import { ExactValue } from "./exact-value.ts";
import type { buildOcfIndex } from "./ocf/reference-index.ts";
import {
  recordField,
  recordList,
  textField,
} from "./ocf/relationship-types.ts";
import type { JsonFields, OcfTransaction } from "./ocf/relationship-types.ts";
import { compareText } from "./ocf/replay-order.ts";
import {
  advanceVestingStatementDay,
  firstVestingStatementDay,
  formatVestingStatementDay,
  isVestingStatementDay,
  lastRepresentativeVestingStatementDay,
  parseVestingStatementDay,
  vestingStatementDayOfMonth,
} from "./vesting-statement-dates.ts";
import type {
  VestingStatementDayPolicy,
  VestingStatementPeriod,
} from "./vesting-statement-dates.ts";

type OcfSnapshot = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];

const zero = ExactValue.fromInteger(0n);
const one = ExactValue.fromInteger(1n);
const maxTranches = 10_000;
const maxContingentScheduleChecks = 1_000_000;
const contingentStart = "9999-12-31";
const maxDuration = { DAYS: 3_652_424, MONTHS: 119_999, YEARS: 9_999 };

const failureMessages = {
  missing_security: "The security is absent from the vesting snapshot.",
  missing_terms: "The security has no v2 vesting template.",
  unsupported_terms: "Expected a v2 equity compensation vesting template.",
  invalid_quantity:
    "The grant quantity is invalid or exceeds the share precision.",
  invalid_order:
    "Vesting statement orders must be consecutive starting at one.",
  invalid_percentage: "A vesting percentage is outside the accepted range.",
  invalid_total_percentage: "Vesting statements must allocate the full grant.",
  invalid_cliff:
    "The cliff must fit within its schedule and statement allocation.",
  unsupported_schedule:
    "A vesting schedule uses an unsupported calendar combination.",
  duplicate_event:
    "A named event has more than one transaction for this security.",
  calculation_limit: "The vesting calculation exceeds its supported bounds.",
} as const;

type FailureCode = keyof typeof failureMessages;
type Failure = { ok: false; code: FailureCode; message: string };

class VestingStatementError extends Error {
  readonly code: FailureCode;
  constructor(code: FailureCode) {
    super(failureMessages[code]);
    this.code = code;
  }
}

function reject(code: FailureCode): never {
  throw new VestingStatementError(code);
}

interface StatementSource {
  readonly statementOrder: number;
  readonly eventId?: string;
  readonly eventTransactionId?: string;
}

export interface VestingStatementTranche extends StatementSource {
  readonly date: string;
  readonly quantity: ExactValue;
}

export interface UnresolvedVestingStatement extends StatementSource {
  readonly reason: "contingent_start" | "missing_event";
  readonly quantity: ExactValue;
}

interface PendingVestingDateBound {
  readonly earliestDate: string | undefined;
  readonly nominalDate: string | undefined;
  readonly reason: UnresolvedVestingStatement["reason"];
  readonly eventId: string | undefined;
  readonly quantity: ExactValue;
}

export interface VestingStatementResolution {
  readonly securityId: string;
  readonly issuanceId: string;
  readonly issuanceDate: string;
  readonly termsId: string;
  readonly commencementDate: string | undefined;
  readonly grantQuantity: ExactValue;
  readonly tranches: readonly VestingStatementTranche[];
  readonly unresolved: readonly UnresolvedVestingStatement[];
  readonly pendingDateBounds: readonly PendingVestingDateBound[];
}

function readAmount(text: string) {
  // T05 already checked the decimal syntax. Apply T02's arithmetic bound.
  try {
    return ExactValue.fromDecimal(text);
  } catch (error) {
    if (error instanceof RangeError) reject("calculation_limit");
    throw error;
  }
}

function readPercentage(text: string) {
  const value = readAmount(text);
  if (value.compare(zero) < 0 || value.compare(one) > 0)
    reject("invalid_percentage");
  return value;
}

interface Schedule {
  readonly occurrences: number;
  readonly period: number;
  readonly unit: VestingStatementPeriod;
  readonly policy: VestingStatementDayPolicy;
  readonly cliff?: {
    readonly length: number;
    readonly unit: VestingStatementPeriod;
    readonly fraction: ExactValue;
    readonly requiresLaterInstallment: boolean;
  };
}

function readSchedule(fields: JsonFields, fraction: ExactValue): Schedule {
  // These shapes and enumerations have already been checked by T05 through T15.
  const occurrences = fields.occurrences as number;
  const period = fields.period as number;
  const unit = fields.period_type as VestingStatementPeriod;
  const duration = period * occurrences;
  if (occurrences > maxTranches || duration > maxDuration[unit])
    reject("calculation_limit");
  const policy = fields.vesting_day_of_month as
    VestingStatementDayPolicy | undefined;
  if (unit === "DAYS" && policy && policy !== "VESTING_START_DAY")
    reject("unsupported_schedule");

  const common = {
    occurrences,
    period,
    unit,
    policy: policy ?? ("VESTING_START_DAY" as const),
  };
  const cliff = recordField(fields, "cliff");
  if (!cliff) return common;

  const cliffUnit = cliff.period_type as VestingStatementPeriod;
  const length = cliff.length as number;
  if (length > maxDuration[cliffUnit]) reject("calculation_limit");
  const cliffFraction = readPercentage(textField(cliff, "percentage")!);
  const allocation = cliffFraction.compare(fraction);
  if (allocation > 0) reject("invalid_cliff");

  return {
    ...common,
    cliff: {
      length,
      unit: cliffUnit,
      fraction: cliffFraction,
      requiresLaterInstallment: allocation < 0,
    },
  };
}

function installmentDay(
  schedule: Schedule,
  anchor: number,
  commencementDay: number,
  installment: number,
) {
  return advanceVestingStatementDay(
    anchor,
    schedule.period * installment,
    schedule.unit,
    { commencementDay, dayOfMonth: schedule.policy },
  );
}

interface ScheduleDays {
  readonly end: number;
  readonly first: number;
  readonly last: number;
  readonly cliffDay: number | undefined;
}

function scheduleDays(
  schedule: Schedule,
  anchor: number,
  commencementDay: number,
): ScheduleDays | "nominal_overflow" | "calculation_limit" | "invalid_cliff" {
  const { occurrences, period, unit, cliff } = schedule;
  const end = advanceVestingStatementDay(anchor, period * occurrences, unit);
  if (!isVestingStatementDay(end)) return "nominal_overflow";

  // Installments are nondecreasing for a fixed commencement and anchor.
  const first = installmentDay(schedule, anchor, commencementDay, 1);
  const last =
    occurrences === 1 || period === 0
      ? first
      : installmentDay(schedule, anchor, commencementDay, occurrences);
  if (!isVestingStatementDay(first) || !isVestingStatementDay(last))
    return "calculation_limit";

  let cliffDay;
  if (cliff) {
    cliffDay = advanceVestingStatementDay(anchor, cliff.length, cliff.unit);
    if (!isVestingStatementDay(cliffDay)) return "calculation_limit";
    if (
      cliffDay > Math.max(end, last) ||
      (cliff.requiresLaterInstallment && cliffDay >= last)
    )
      return "invalid_cliff";
  }
  return { end, first, last, cliffDay };
}

function validateContingentSchedules(schedules: readonly Schedule[]) {
  let remainingChecks = maxContingentScheduleChecks;
  let failure: "calculation_limit" | "invalid_cliff" = "calculation_limit";
  // Every date in the chain shifts by 400 years when commencement does.
  // Also check the first day of the next cycle in case the first calendar
  // day of the initial cycle was rejected by a minus-one installment.
  for (
    let start = firstVestingStatementDay;
    start <= lastRepresentativeVestingStatementDay;
    start++
  ) {
    const commencementDay = vestingStatementDayOfMonth(start);
    let anchor = start;
    let feasible = true;
    for (const schedule of schedules) {
      if (remainingChecks-- === 0) reject("calculation_limit");
      const days = scheduleDays(schedule, anchor, commencementDay);
      // Each nominal advance is nondecreasing in its anchor, so no later
      // candidate can fit once the nominal chain reaches past the calendar.
      if (days === "nominal_overflow") reject(failure);
      if (typeof days === "string") {
        if (days === "invalid_cliff") failure = days;
        feasible = false;
        break;
      }
      anchor = days.end;
    }
    if (feasible) return;
  }
  reject(failure);
}

function* readStatements(terms: JsonFields) {
  const records = recordList(terms, "statements");
  if (records.length > maxTranches) reject("calculation_limit");
  const ordered = records
    .slice()
    .sort((left, right) => Number(left.order) - Number(right.order));

  let cumulative = zero;
  let remainingWork = maxTranches;
  for (const [index, statement] of ordered.entries()) {
    const statementOrder = index + 1;
    if (statement.order !== statementOrder) reject("invalid_order");
    const fraction = readPercentage(textField(statement, "percentage")!);
    const next = cumulative.add(fraction);
    if (next.compare(one) > 0) reject("invalid_total_percentage");

    const fields = recordField(statement, "schedule");
    const schedule = fields && readSchedule(fields, fraction);
    remainingWork -= schedule
      ? schedule.occurrences + Number(!!schedule.cliff)
      : 1;
    if (remainingWork < 0) reject("calculation_limit");

    const eventCondition = recordField(statement, "event_condition");
    const eventId = eventCondition && textField(eventCondition, "event_id")!;
    yield { statementOrder, cumulative, fraction, eventId, schedule };
    cumulative = next;
  }
  if (cumulative.compare(one) !== 0) reject("invalid_total_percentage");
}

/** Check an OCF schema-validated v2 template before any grant uses it. */
export function validateVestingStatementTemplate(
  terms: JsonFields,
): { ok: true } | Failure {
  try {
    if (terms.object_type !== "VESTING_TERMS" || !terms.statements)
      reject("unsupported_terms");
    const schedules: Schedule[] = [];
    for (const { schedule } of readStatements(terms)) {
      if (schedule) schedules.push(schedule);
    }
    // No grant date exists yet. Require a feasible commencement for the chain.
    if (schedules.length > 0) validateContingentSchedules(schedules);
    return { ok: true };
  } catch (error) {
    if (error instanceof VestingStatementError)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}

function expandSchedule(
  schedule: Schedule,
  fraction: ExactValue,
  anchor: number,
  commencementDay: number,
  { first, last, cliffDay }: ScheduleDays,
) {
  const installments: number[] = [];
  for (let index = 1; index <= schedule.occurrences; index++) {
    const day =
      index === 1 || schedule.period === 0
        ? first
        : index === schedule.occurrences
          ? last
          : installmentDay(schedule, anchor, commencementDay, index);
    if (cliffDay === undefined || day > cliffDay) installments.push(day);
  }
  const cliffFraction = schedule.cliff?.fraction ?? zero;
  const balance = fraction.subtract(cliffFraction);

  const points = installments.map((day, index) => ({
    date: formatVestingStatementDay(day),
    through: cliffFraction.add(
      balance.multiply(
        ExactValue.fromRatio(BigInt(index + 1), BigInt(installments.length)),
      ),
    ),
  }));
  if (cliffDay !== undefined)
    points.unshift({
      date: formatVestingStatementDay(cliffDay),
      through: cliffFraction,
    });
  return points;
}

function eventsFor(snapshot: OcfSnapshot, securityId: string) {
  const events = new Map<string, OcfTransaction>();
  for (const transaction of snapshot.transactions) {
    if (
      transaction.object_type !== "TX_VESTING_EVENT" ||
      transaction.security_id !== securityId
    )
      continue;
    const id = textField(transaction, "event_id");
    if (id === undefined) continue;
    if (events.has(id)) reject("duplicate_event");
    events.set(id, transaction);
  }
  return events;
}

/** Resolve the declarative v2 template as observed by a T15 replay snapshot. */
export function resolveVestingStatements(
  snapshot: OcfSnapshot,
  securityId: string,
  shareScale = 0,
): { ok: true; value: VestingStatementResolution } | Failure {
  try {
    return { ok: true, value: resolve(snapshot, securityId, shareScale) };
  } catch (error) {
    if (error instanceof VestingStatementError)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}

function resolve(
  snapshot: OcfSnapshot,
  securityId: string,
  shareScale: number,
): VestingStatementResolution {
  const security = snapshot.securityById(securityId);
  if (!security) reject("missing_security");
  const { issuance } = security;
  const termsId = textField(issuance, "vesting_template_id");
  if (termsId === undefined) reject("missing_terms");
  const terms = snapshot.objectById(termsId);
  if (
    security.kind !== "compensation" ||
    terms?.object_type !== "VESTING_TERMS" ||
    !terms.statements
  )
    reject("unsupported_terms");

  const grantQuantity = readAmount(textField(issuance, "quantity")!);
  if (
    !Number.isInteger(shareScale) ||
    shareScale < 0 ||
    shareScale > 10 ||
    grantQuantity.compare(zero) < 0
  ) {
    reject("invalid_quantity");
  }
  const quantumDenominator = 10n ** BigInt(shareScale);
  if (quantumDenominator % grantQuantity.denominator !== 0n)
    reject("invalid_quantity");
  const start = textField(issuance, "vesting_start_date")!;
  const commencementDate = start === contingentStart ? undefined : start;
  let anchor = parseVestingStatementDay(start);
  const commencementDay = vestingStatementDayOfMonth(anchor);
  const events = eventsFor(snapshot, securityId);
  const tranches: VestingStatementTranche[] = [];
  const unresolved: UnresolvedVestingStatement[] = [];
  const pendingDateBounds: PendingVestingDateBound[] = [];
  const pendingSchedules: Schedule[] = [];
  let allocated = 0n;

  function allocate(through: ExactValue): ExactValue {
    const next = grantQuantity.multiply(through).round(shareScale, "floor");
    const quantity = ExactValue.fromRatio(next - allocated, quantumDenominator);
    allocated = next;
    return quantity;
  }

  for (const {
    statementOrder,
    cumulative,
    fraction,
    eventId,
    schedule,
  } of readStatements(terms)) {
    const event = eventId === undefined ? undefined : events.get(eventId);
    const source = {
      statementOrder,
      ...(eventId === undefined ? {} : { eventId }),
      ...(event ? { eventTransactionId: event.id } : {}),
    };
    let points;
    if (schedule) {
      if (commencementDate === undefined) {
        pendingSchedules.push(schedule);
      } else {
        const days = scheduleDays(schedule, anchor, commencementDay);
        if (typeof days === "string")
          reject(days === "nominal_overflow" ? "calculation_limit" : days);
        points = expandSchedule(
          schedule,
          fraction,
          anchor,
          commencementDay,
          days,
        );
        anchor = days.end;
      }
    }
    const reason =
      schedule && !points
        ? "contingent_start"
        : eventId !== undefined && !event
          ? "missing_event"
          : undefined;
    // T15 requires every vesting event to occur on or after its security's issuance.
    const gateDate =
      event?.date ?? (eventId === undefined ? undefined : issuance.date);
    let pendingQuantity = zero;
    for (const point of points ?? [{ date: undefined, through: fraction }]) {
      const quantity = allocate(cumulative.add(point.through));
      if (quantity.compare(zero) <= 0) continue;
      const date =
        gateDate && (!point.date || gateDate > point.date)
          ? gateDate
          : point.date;
      if (reason) {
        pendingQuantity = pendingQuantity.add(quantity);
        pendingDateBounds.push({
          earliestDate: date,
          nominalDate: point.date,
          reason,
          eventId,
          quantity,
        });
      } else {
        tranches.push({ ...source, date: date!, quantity });
      }
    }
    if (reason)
      unresolved.push({ ...source, reason, quantity: pendingQuantity });
  }
  if (pendingSchedules.length > 0)
    validateContingentSchedules(pendingSchedules);

  tranches.sort(
    (left, right) =>
      compareText(left.date, right.date) ||
      left.statementOrder - right.statementOrder,
  );
  return {
    securityId,
    issuanceId: issuance.id,
    issuanceDate: issuance.date,
    termsId,
    commencementDate,
    grantQuantity,
    tranches,
    unresolved,
    pendingDateBounds,
  };
}
