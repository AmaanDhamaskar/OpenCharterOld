import { isDate } from "./ocf/schema-formats.ts";

export type VestingStatementPeriod = "DAYS" | "MONTHS" | "YEARS";

export const firstVestingStatementDate = "0000-01-01";
const monthsInCycle = 400 * 12;
const monthsInCalendar = 10_000 * 12;
const daysInCycle = 146_097;
const millisecondsPerDay = 86_400_000;
const monthStarts = Array.from(
  { length: 2 * monthsInCycle + 1 },
  (_, month) => {
    const date = new Date(`${firstVestingStatementDate}T00:00:00Z`);
    return date.setUTCMonth(month) / millisecondsPerDay;
  },
);

/** Elapsed civil days across the possible anchor months for a nominal duration. */
export function vestingStatementMonthBounds(months: number) {
  // Gregorian month lengths repeat every 400 years. Scan at most one cycle,
  // restricted to anchor months whose target stays in the four-digit calendar.
  const remainder = months % monthsInCycle;
  const cycleDays = ((months - remainder) / monthsInCycle) * daysInCycle;
  const anchorMonths = Math.min(monthsInCycle, monthsInCalendar - months);
  let earliestNominalEnd = Infinity;
  let latestNominalEnd = -Infinity;
  let latestMonthEnd = -Infinity;
  for (let anchor = 0; anchor < anchorMonths; anchor++) {
    const target = anchor + remainder;
    const elapsedDays = monthStarts[target] - monthStarts[anchor];
    const anchorDays = monthStarts[anchor + 1] - monthStarts[anchor];
    const targetDays = monthStarts[target + 1] - monthStarts[target];
    // Clamping can shorten the duration for a late anchor day. An anchor on
    // the first day gives the latest nominal end and month end in elapsed days.
    earliestNominalEnd = Math.min(
      earliestNominalEnd,
      elapsedDays + Math.min(0, targetDays - anchorDays),
    );
    latestNominalEnd = Math.max(latestNominalEnd, elapsedDays);
    latestMonthEnd = Math.max(latestMonthEnd, elapsedDays + targetDays - 1);
  }
  return {
    earliestNominalEnd: earliestNominalEnd + cycleDays,
    latestNominalEnd: latestNominalEnd + cycleDays,
    latestMonthEnd: latestMonthEnd + cycleDays,
  };
}

export type VestingStatementDayPolicy =
  | "VESTING_START_DAY"
  | "FIRST_DAY_OF_MONTH"
  | "LAST_DAY_OF_MONTH"
  | "VESTING_START_DAY_MINUS_ONE";

interface GridPolicy {
  readonly commencement: string;
  readonly dayOfMonth: VestingStatementDayPolicy;
}

/** A nominal duration, or one installment on the corresponding calendar grid. */
export function vestingStatementDate(
  anchor: string,
  length: number,
  unit: VestingStatementPeriod,
  grid?: GridPolicy,
): string | undefined {
  const date = new Date(`${anchor}T00:00:00Z`);
  if (unit === "DAYS") {
    date.setUTCDate(date.getUTCDate() + length);
  } else {
    const month =
      date.getUTCMonth() + (unit === "YEARS" ? 12 * length : length);
    date.setUTCMonth(month + 1, 0);
    const monthEnd = date.getUTCDate();
    const day = grid
      ? Number(grid.commencement.slice(8))
      : Number(anchor.slice(8));
    const clamped = Math.min(day, monthEnd);
    switch (grid?.dayOfMonth) {
      case "FIRST_DAY_OF_MONTH":
        date.setUTCDate(1);
        break;
      case "LAST_DAY_OF_MONTH":
        break;
      case "VESTING_START_DAY_MINUS_ONE":
        date.setUTCDate(clamped - 1);
        break;
      default:
        date.setUTCDate(clamped);
    }
  }
  if (!Number.isFinite(date.getTime())) return;
  const result = date.toISOString().slice(0, 10);
  return isDate(result) ? result : undefined;
}
