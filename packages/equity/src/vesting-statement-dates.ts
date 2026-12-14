import { isDate } from "./ocf/schema-formats.ts";

export type VestingStatementPeriod = "DAYS" | "MONTHS" | "YEARS";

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
  if (length === 0) return anchor;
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
