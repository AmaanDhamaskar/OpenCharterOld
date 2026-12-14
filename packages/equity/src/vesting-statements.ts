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
  firstVestingStatementDate,
  vestingStatementDate,
  vestingStatementMonthBounds,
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

export interface VestingStatementResolution {
  readonly securityId: string;
  readonly issuanceId: string;
  readonly issuanceDate: string;
  readonly termsId: string;
  readonly commencementDate: string | undefined;
  readonly grantQuantity: ExactValue;
  readonly tranches: readonly VestingStatementTranche[];
  readonly unresolved: readonly UnresolvedVestingStatement[];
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
  };
}

function validateCliffDates(
  duration: number,
  unit: VestingStatementPeriod,
  length: number,
  cliffUnit: VestingStatementPeriod,
  policy: VestingStatementDayPolicy,
  partialCliff: boolean,
  atCommencement: boolean,
) {
  const durationMonths = unit === "YEARS" ? 12 * duration : duration;
  const cliffMonths = cliffUnit === "YEARS" ? 12 * length : length;
  let earliestCliff = length;
  let latestEnd = duration;
  let latestInstallment = duration;

  if (unit === "DAYS") {
    if (cliffUnit !== "DAYS")
      earliestCliff =
        vestingStatementMonthBounds(cliffMonths).earliestNominalEnd;
  } else if (cliffUnit === "DAYS") {
    const { latestNominalEnd, latestMonthEnd } =
      vestingStatementMonthBounds(durationMonths);
    latestEnd = latestNominalEnd;
    latestInstallment =
      policy === "LAST_DAY_OF_MONTH" ||
      (!atCommencement && policy !== "FIRST_DAY_OF_MONTH")
        ? latestMonthEnd
        : latestNominalEnd;
    if (policy === "VESTING_START_DAY_MINUS_ONE") latestInstallment--;
  } else {
    // For two calendar durations, compare target months directly. The last
    // installment can follow its nominal end when the grid uses month end or
    // an original commencement day later than the chained anchor day.
    const installmentCannotFollowNominalEnd =
      policy === "FIRST_DAY_OF_MONTH" ||
      (atCommencement && policy !== "LAST_DAY_OF_MONTH");
    if (
      cliffMonths > durationMonths ||
      (cliffMonths === durationMonths &&
        installmentCannotFollowNominalEnd &&
        partialCliff)
    )
      reject("invalid_cliff");
    return;
  }

  if (
    earliestCliff > Math.max(latestEnd, latestInstallment) ||
    (partialCliff && earliestCliff >= latestInstallment)
  )
    reject("invalid_cliff");
}

function readSchedule(
  fields: JsonFields,
  fraction: ExactValue,
  atCommencement: boolean,
): Schedule {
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

  validateCliffDates(
    duration,
    unit,
    length,
    cliffUnit,
    common.policy,
    allocation < 0,
    atCommencement,
  );

  return {
    ...common,
    cliff: { length, unit: cliffUnit, fraction: cliffFraction },
  };
}

function dateOrReject(date: string | undefined): string {
  if (!date) reject("calculation_limit");
  return date;
}

function expandSchedule(
  schedule: Schedule,
  fraction: ExactValue,
  anchor: string,
  commencement: string,
  end: string,
) {
  const { occurrences, period, unit, policy, cliff } = schedule;
  const dates = Array.from({ length: occurrences }, (_, index) =>
    dateOrReject(
      vestingStatementDate(anchor, period * (index + 1), unit, {
        commencement,
        dayOfMonth: policy,
      }),
    ),
  );
  const cliffDate = cliff
    ? dateOrReject(vestingStatementDate(anchor, cliff.length, cliff.unit))
    : undefined;
  if (cliffDate && cliffDate > end && cliffDate > dates[dates.length - 1])
    reject("invalid_cliff");

  const installments = cliffDate
    ? dates.filter((date) => date > cliffDate)
    : dates;
  const cliffFraction = cliff?.fraction ?? zero;
  const balance = fraction.subtract(cliffFraction);
  if (installments.length === 0 && balance.compare(zero) > 0)
    reject("invalid_cliff");

  const points = installments.map((date, index) => ({
    date,
    through: cliffFraction.add(
      balance.multiply(
        ExactValue.fromRatio(BigInt(index + 1), BigInt(installments.length)),
      ),
    ),
  }));
  if (cliffDate) points.unshift({ date: cliffDate, through: cliffFraction });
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
  // Civil advances are nondecreasing in the anchor. A contingent nominal
  // chain that overflows from the earliest date cannot fit from a later date.
  let anchor = commencementDate ?? firstVestingStatementDate;
  let atCommencement = true;
  const events = eventsFor(snapshot, securityId);
  const records = recordList(terms, "statements");
  if (records.length > maxTranches) reject("calculation_limit");
  const ordered = records
    .slice()
    .sort((left, right) => Number(left.order) - Number(right.order));

  const tranches: VestingStatementTranche[] = [];
  const unresolved: UnresolvedVestingStatement[] = [];
  let cumulative = zero;
  let allocated = 0n;
  let remainingWork = maxTranches;

  function allocate(through: ExactValue): ExactValue {
    const next = grantQuantity
      .multiply(cumulative.add(through))
      .round(shareScale, "floor");
    const quantity = ExactValue.fromRatio(next - allocated, quantumDenominator);
    allocated = next;
    return quantity;
  }

  for (const [index, statement] of ordered.entries()) {
    const statementOrder = index + 1;
    if (statement.order !== statementOrder) reject("invalid_order");
    const fraction = readPercentage(textField(statement, "percentage")!);
    const next = cumulative.add(fraction);
    if (next.compare(one) > 0) reject("invalid_total_percentage");

    const eventCondition = recordField(statement, "event_condition");
    const eventId = eventCondition && textField(eventCondition, "event_id")!;
    const event = eventId === undefined ? undefined : events.get(eventId);
    const source = {
      statementOrder,
      ...(eventId === undefined ? {} : { eventId }),
      ...(event ? { eventTransactionId: event.id } : {}),
    };
    const fields = recordField(statement, "schedule");
    const schedule = fields && readSchedule(fields, fraction, atCommencement);
    if (schedule && schedule.period !== 0) atCommencement = false;
    remainingWork -= schedule
      ? schedule.occurrences + Number(!!schedule.cliff)
      : 1;
    if (remainingWork < 0) reject("calculation_limit");

    let points;
    if (schedule) {
      const end = dateOrReject(
        vestingStatementDate(
          anchor,
          schedule.period * schedule.occurrences,
          schedule.unit,
        ),
      );
      if (commencementDate !== undefined)
        points = expandSchedule(
          schedule,
          fraction,
          anchor,
          commencementDate,
          end,
        );
      anchor = end;
    }
    if ((schedule && !points) || (eventId !== undefined && !event)) {
      const reason = schedule && !points ? "contingent_start" : "missing_event";
      const quantity = allocate(fraction);
      unresolved.push({ ...source, reason, quantity });
    } else {
      for (const point of points ?? [
        { date: event!.date, through: fraction },
      ]) {
        const quantity = allocate(point.through);
        const date = event && event.date > point.date ? event.date : point.date;
        if (quantity.compare(zero) > 0)
          tranches.push({ ...source, date, quantity });
      }
    }
    cumulative = next;
  }
  if (cumulative.compare(one) !== 0) reject("invalid_total_percentage");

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
  };
}
