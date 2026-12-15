import type { JsonFields } from "./ocf/relationship-types.ts";
import {
  installmentDate,
  VESTING_START_DAY,
  vestingMonthDay,
} from "./vesting-condition-dates.ts";
import type { VestingPeriod } from "./vesting-condition-dates.ts";

type Trigger = {
  readonly fixedDate?: string;
  readonly period?: VestingPeriod;
  readonly anchor?: JsonFields;
};

type DateRange = { earliest: number; latest: number };
type RelativeDateError = "invalid_date_order" | "calculation_limit";

const dayMilliseconds = 86_400_000;
const maxRangeVisits = 100_000;

function civilDay(date: string) {
  return Date.parse(date) / dayMilliseconds;
}

function dateAt(day: number) {
  return new Date(day * dayMilliseconds).toISOString().slice(0, 10);
}

const lastDay = civilDay("9999-12-31");

function firstMatchingDay(
  range: DateRange,
  predicate: (day: number) => boolean,
) {
  if (predicate(range.earliest)) return range.earliest;
  if (!predicate(range.latest)) return range.latest + 1;
  let first = range.earliest + 1;
  let end = range.latest;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (predicate(middle)) end = middle;
    else first = middle + 1;
  }
  return first;
}

function restrictStartDay(range: DateRange, day: number) {
  // The day must actually occur in the start month. Scanning from either
  // endpoint takes at most the rest of a month plus one shorter month.
  while (range.earliest <= range.latest) {
    if (Number(dateAt(range.earliest).slice(8)) === day) break;
    range.earliest++;
  }
  while (range.latest >= range.earliest) {
    if (Number(dateAt(range.latest).slice(8)) === day) break;
    range.latest--;
  }
}

export function validateVestingDates(
  issuanceDate: string | undefined,
  ordered: readonly JsonFields[],
  prerequisites: ReadonlyMap<JsonFields, ReadonlySet<JsonFields>>,
  triggers: ReadonlyMap<JsonFields, Trigger>,
  start: JsonFields | undefined,
): RelativeDateError | undefined {
  // Terms with no issuance can use the full supported civil date range.
  const issued = civilDay(issuanceDate ?? "0000-01-01");
  const recordedStart = start && triggers.get(start)!.fixedDate;
  const usesStartDay = ordered.some(
    (fields) =>
      triggers.get(fields)!.period?.day_of_month === VESTING_START_DAY,
  );
  let visits = 0;

  function check(startDay?: number): RelativeDateError | undefined {
    const ranges = new Map(
      ordered.map((fields) => {
        const { fixedDate } = triggers.get(fields)!;
        const fixed = fixedDate === undefined ? undefined : civilDay(fixedDate);
        return [
          fields,
          {
            earliest: fixed === undefined ? issued : Math.max(issued, fixed),
            latest: fixed ?? lastDay,
          },
        ];
      }),
    );
    const startRange = start && ranges.get(start)!;
    const reverse = [...ordered].reverse();
    const propagation = { changed: false };

    function constrain(range: DateRange, earliest: number, latest: number) {
      if (earliest > range.earliest || latest < range.latest) {
        range.earliest = Math.max(range.earliest, earliest);
        range.latest = Math.min(range.latest, latest);
        propagation.changed = true;
      }
      if (range === startRange && startDay !== undefined)
        restrictStartDay(range, startDay);
      return range.earliest <= range.latest;
    }

    function propagate(fields: JsonFields): RelativeDateError | undefined {
      const completion = ranges.get(fields)!;
      const { period, anchor } = triggers.get(fields)!;
      const parents = prerequisites.get(fields);
      visits += 1 + (parents?.size ?? 0);
      if (visits > maxRangeVisits) return "calculation_limit";
      if (completion.earliest > completion.latest) return "invalid_date_order";

      let latestFirst = completion.latest;
      if (period) {
        const anchorRange = ranges.get(anchor!)!;
        const monthDay =
          period.day_of_month === VESTING_START_DAY
            ? startDay
            : vestingMonthDay(period);
        function installment(at: number, index: number) {
          const date = installmentDate(dateAt(at), period!, index, monthDay);
          return date ? civilDay(date) : Infinity;
        }
        const firstIndex = Math.max(1, period.cliff_installment ?? 0);
        const finalIndex = period.occurrences;
        const minimumFinal = installment(anchorRange.earliest, finalIndex);
        if (!Number.isFinite(minimumFinal)) return "calculation_limit";

        let minimumFirst = issued;
        for (const parent of parents ?? [])
          minimumFirst = Math.max(minimumFirst, ranges.get(parent)!.earliest);

        const earliest = firstMatchingDay(
          anchorRange,
          (at) =>
            installment(at, firstIndex) >= minimumFirst &&
            installment(at, finalIndex) >= completion.earliest,
        );
        const latest =
          firstMatchingDay(
            anchorRange,
            (at) => installment(at, finalIndex) > completion.latest,
          ) - 1;
        if (!constrain(anchorRange, earliest, latest))
          return "invalid_date_order";
        if (
          !constrain(
            completion,
            installment(anchorRange.earliest, finalIndex),
            installment(anchorRange.latest, finalIndex),
          )
        )
          return "invalid_date_order";
        latestFirst = installment(anchorRange.latest, firstIndex);
      }

      for (const parent of parents ?? []) {
        const prerequisite = ranges.get(parent)!;
        if (!constrain(prerequisite, issued, latestFirst))
          return "invalid_date_order";
        if (!period && !constrain(completion, prerequisite.earliest, lastDay))
          return "invalid_date_order";
      }
    }

    if (startRange && !constrain(startRange, issued, lastDay))
      return "invalid_date_order";
    // At a fixed point the earliest dates simultaneously satisfy all
    // prerequisites and installment equalities for this choice of start day.
    do {
      propagation.changed = false;
      for (const pass of [ordered, reverse]) {
        for (const fields of pass) {
          const error = propagate(fields);
          if (error) return error;
        }
      }
    } while (propagation.changed);
  }

  if (!usesStartDay) return check();
  if (recordedStart) return check(Number(recordedStart.slice(8)));

  // Test one shared calendar day at a time so different branches cannot
  // silently assume different days for the same unrecorded start.
  let error: RelativeDateError = "invalid_date_order";
  for (let day = 1; day <= 31; day++) {
    const candidate = check(day);
    if (!candidate) return;
    if (candidate === "calculation_limit") error = candidate;
    if (visits > maxRangeVisits) break;
  }
  return error;
}
