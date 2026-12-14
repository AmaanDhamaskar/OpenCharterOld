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

export function installmentDate(
  anchor: string,
  period: VestingPeriod,
  installment: number,
  start: string | undefined,
): string | undefined {
  const offset = period.length * installment;
  if (!Number.isSafeInteger(offset)) return;
  const date = new Date(`${anchor}T00:00:00Z`);
  if (period.type === "DAYS") {
    date.setUTCDate(date.getUTCDate() + offset);
  } else {
    const month = date.getUTCMonth() + offset;
    const day = Number(
      period.day_of_month === VESTING_START_DAY
        ? start!.slice(8)
        : period.day_of_month!.slice(0, 2),
    );
    date.setUTCMonth(month + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  }

  if (!Number.isFinite(date.getTime())) return;
  const result = date.toISOString().slice(0, 10);
  if (isDate(result)) return result;
}
