import { isDate } from "./ocf/schema-formats.ts";

/** A relative interval validated against the v1 vesting period schema. */
export interface VestingPeriod {
  readonly type: "DAYS" | "MONTHS";
  readonly length: number;
  readonly occurrences: number;
  readonly cliff_installment?: number;
  readonly day_of_month?: string;
}

export interface VestingDateBound {
  readonly earliest: string;
  readonly exact?: string;
}

export const VESTING_START_DAY = "VESTING_START_DAY_OR_LAST_DAY_OF_MONTH";

function dayOfMonth(date: string): number {
  return Number(date.slice(8));
}

export function vestingMonthDay(period: VestingPeriod, start?: string) {
  if (period.type === "DAYS") return;
  return period.day_of_month === VESTING_START_DAY
    ? dayOfMonth(start!)
    : Number(period.day_of_month!.slice(0, 2));
}

function calendarDate(anchor: string, offset: number, day?: number) {
  const date = new Date(`${anchor}T00:00:00Z`);
  if (day === undefined) {
    date.setUTCDate(date.getUTCDate() + offset);
  } else {
    date.setUTCMonth(date.getUTCMonth() + offset + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  }
  if (!Number.isFinite(date.getTime())) return;
  const result = date.toISOString().slice(0, 10);
  if (isDate(result)) return result;
}

export function installmentDate(
  anchor: string,
  period: VestingPeriod,
  installment: number,
  day: number | undefined,
): string | undefined {
  const offset = period.length * installment;
  if (!Number.isSafeInteger(offset)) return;
  return calendarDate(anchor, offset, day);
}

function nextStartWithDay(earliest: string, day: number) {
  // No two consecutive months lack a day of the month in the range 1–31.
  for (let offset = 0; offset <= 2; offset++) {
    const candidate = calendarDate(earliest, offset, day);
    if (!candidate) return;
    if (candidate >= earliest && dayOfMonth(candidate) === day)
      return candidate;
  }
}

type RelativeDateError = "invalid_date_order" | "calculation_limit";

function completionForDay(
  anchor: VestingDateBound,
  period: VestingPeriod,
  prerequisite: string,
  day: number | undefined,
  usesStartAsAnchor = false,
): string {
  const first = Math.max(1, period.cliff_installment ?? 0);
  const firstDate = installmentDate(anchor.earliest, period, first, day);
  if (!firstDate) return "calculation_limit";
  if (firstDate >= prerequisite)
    return (
      installmentDate(anchor.earliest, period, period.occurrences, day) ??
      "calculation_limit"
    );
  if (anchor.exact) return "invalid_date_order";

  const remaining = period.occurrences - first;
  if (day === undefined)
    return (
      installmentDate(prerequisite, period, remaining, day) ??
      "calculation_limit"
    );

  // Advance the earliest first installment to the first eligible month.
  const inPrerequisiteMonth = calendarDate(prerequisite, 0, day)!;
  const eligibleFirst =
    inPrerequisiteMonth >= prerequisite
      ? inPrerequisiteMonth
      : calendarDate(prerequisite, 1, day);
  if (!eligibleFirst) return "calculation_limit";
  if (usesStartAsAnchor) {
    // A start-day anchor must actually have this day in the chosen month.
    const firstAnchorMonth = calendarDate(
      eligibleFirst,
      -period.length * first,
      1,
    )!;
    const eligibleStart = nextStartWithDay(firstAnchorMonth, day);
    if (!eligibleStart) return "calculation_limit";
    return (
      installmentDate(eligibleStart, period, period.occurrences, day) ??
      "calculation_limit"
    );
  }
  return (
    installmentDate(eligibleFirst, period, remaining, day) ??
    "calculation_limit"
  );
}

export function relativeCompletionBound(
  anchor: VestingDateBound,
  period: VestingPeriod,
  prerequisite: string,
  start?: VestingDateBound,
): VestingDateBound | RelativeDateError {
  if (period.day_of_month !== VESTING_START_DAY || start?.exact) {
    const day = vestingMonthDay(period, start?.exact);
    const date = completionForDay(anchor, period, prerequisite, day);
    if (date === "invalid_date_order" || date === "calculation_limit")
      return date;
    return { earliest: date, exact: anchor.exact ? date : undefined };
  }

  // An unrecorded start can supply any day still possible from its lower bound.
  let earliest: string | undefined;
  let error: RelativeDateError = "calculation_limit";
  const sameAnchor = anchor === start;
  for (let day = 1; day <= 31; day++) {
    const possibleStart = nextStartWithDay(start!.earliest, day);
    if (!possibleStart) continue;
    const candidate = completionForDay(
      sameAnchor ? { earliest: possibleStart } : anchor,
      period,
      possibleStart > prerequisite ? possibleStart : prerequisite,
      day,
      sameAnchor,
    );
    if (candidate === "invalid_date_order") error = candidate;
    else if (
      candidate !== "calculation_limit" &&
      (!earliest || candidate < earliest)
    )
      earliest = candidate;
  }
  return earliest ? { earliest } : error;
}
