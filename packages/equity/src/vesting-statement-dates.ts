export type VestingStatementPeriod = "DAYS" | "MONTHS" | "YEARS";

export type VestingStatementDayPolicy =
  | "VESTING_START_DAY"
  | "FIRST_DAY_OF_MONTH"
  | "LAST_DAY_OF_MONTH"
  | "VESTING_START_DAY_MINUS_ONE";

const millisecondsPerDay = 86_400_000;
const daysInGregorianCycle = 146_097;
export const firstVestingStatementDay = parseVestingStatementDay("0000-01-01");
const lastVestingStatementDay = parseVestingStatementDay("9999-12-31");
export const lastRepresentativeVestingStatementDay =
  firstVestingStatementDay + daysInGregorianCycle;

export function parseVestingStatementDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / millisecondsPerDay;
}

export function formatVestingStatementDay(day: number): string {
  return new Date(day * millisecondsPerDay).toISOString().slice(0, 10);
}

export function isVestingStatementDay(day: number): boolean {
  return day >= firstVestingStatementDay && day <= lastVestingStatementDay;
}

export function vestingStatementDayOfMonth(day: number): number {
  return new Date(day * millisecondsPerDay).getUTCDate();
}

interface GridPolicy {
  readonly commencementDay: number;
  readonly dayOfMonth: VestingStatementDayPolicy;
}

/** A nominal duration, or one installment on the corresponding calendar grid. */
export function advanceVestingStatementDay(
  anchor: number,
  length: number,
  unit: VestingStatementPeriod,
  grid?: GridPolicy,
): number {
  if (unit === "DAYS" || (!grid && length === 0)) return anchor + length;

  const date = new Date(anchor * millisecondsPerDay);
  const day = grid?.commencementDay ?? date.getUTCDate();
  const month = date.getUTCMonth() + (unit === "YEARS" ? 12 * length : length);
  date.setUTCMonth(month + 1, 0);
  const clamped = Math.min(day, date.getUTCDate());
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
  return date.getTime() / millisecondsPerDay;
}
