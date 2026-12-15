import { isDate } from "./ocf/schema-formats.ts";

/** A relative interval validated against the v1 vesting period schema. */
export interface VestingPeriod {
  readonly type: "DAYS" | "MONTHS";
  readonly length: number;
  readonly occurrences: number;
  readonly cliff_installment?: number;
  readonly day_of_month?: string;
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
