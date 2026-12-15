import { buildStockViews } from "./cap-table-stock.ts";
import { describeCompletedFinancings } from "./completed-financings.ts";
import {
  buildDilutedPositions,
  summarizePositionEntries,
} from "./diluted-positions.ts";
import { ExactValue } from "./exact-value.ts";
import { replayInstruments } from "./instrument-replay.ts";
import { recordField, textField } from "./ocf/relationship-types.ts";
import type { JsonFields } from "./ocf/relationship-types.ts";
import { replayPlans } from "./plan-replay.ts";
import { reconcileStockVesting } from "./stock-vesting.ts";
import { replayWarrants } from "./warrant-replay.ts";

export type CapTableDilutionPolicy = "include-available-reserves";

type Display<T> = T extends ExactValue | bigint
  ? string
  : T extends string | JsonFields
    ? T
    : T extends object
      ? { readonly [Key in keyof T]: Display<T[Key]> }
      : T;

// The replays return plain data with shared references to checked OCF objects.
function display<T>(input: T): Display<T> {
  const seen = new WeakMap<object, object>();
  function convert(value: unknown): unknown {
    if (typeof value === "bigint") return value.toString();
    if (value instanceof ExactValue) {
      const { numerator, denominator } = value;
      return denominator === 1n
        ? numerator.toString()
        : `${numerator}/${denominator}`;
    }
    if (value === null || typeof value !== "object") return value;
    const existing = seen.get(value);
    if (existing) return existing;
    const result: object = Array.isArray(value)
      ? value.map(convert)
      : Object.fromEntries(
          Object.entries(value).map(([key, child]) => [key, convert(child)]),
        );
    seen.set(value, result);
    return Object.freeze(result);
  }
  return convert(input) as Display<T>;
}

/** Build views of an approved ledger revision through an inclusive civil date. */
export function buildCapTable(
  records: unknown,
  asOf: string,
  dilutionPolicy: CapTableDilutionPolicy,
) {
  if (dilutionPolicy !== "include-available-reserves") {
    return {
      ok: false,
      code: "invalid_dilution_policy",
      message: "Choose a supported cap table dilution policy.",
    } as const;
  }

  const checked = replayInstruments(records, asOf);
  if (!checked.ok) return checked;
  const instruments = checked.value;
  const { stock } = instruments;
  const { history } = stock;
  const { snapshot } = history;
  const stockClasses = snapshot.records.flatMap((record) => {
    if (record.object_type !== "STOCK_CLASS") return [];
    const terms = history.stockClassAt(record.id);
    if (!terms) return [];
    return [
      {
        id: record.id,
        name: textField(record, "name")!,
        classType: textField(record, "class_type")!,
        authorization: terms.authorization,
      },
    ];
  });
  const stakeholders = snapshot.records.flatMap((record) =>
    record.object_type === "STAKEHOLDER" && snapshot.issuer
      ? [
          {
            id: record.id,
            legalName: textField(recordField(record, "name")!, "legal_name")!,
          },
        ]
      : [],
  );

  const plans: ReturnType<typeof replayPlans> = snapshot.issuer
    ? replayPlans(instruments)
    : { ok: true, value: [] };
  const warrants = replayWarrants(stock, asOf);
  const vesting = reconcileStockVesting(instruments);
  const financings = describeCompletedFinancings(snapshot);
  const {
    entries,
    byHolder,
    byClass,
    knownTotal,
    total,
    problems,
    replayProblems,
    unpricedInstruments,
  } = buildDilutedPositions(instruments, {
    awardVesting: vesting.ok
      ? { ok: true, value: vesting.value.awards }
      : vesting,
    plans,
    warrants,
  });
  const asConverted = summarizePositionEntries(
    entries.filter(({ kind }) => kind === "stock"),
  );
  const stockViews = buildStockViews(
    stock,
    stockClasses.map(({ id }) => id),
  );

  return {
    ok: true,
    value: display({
      asOf,
      dilutionPolicy,
      issuerAuthorization: history.issuerAt() ?? null,
      stockClasses,
      stakeholders,
      ...stockViews,
      asConverted,
      fullyDiluted: {
        entries,
        byHolder,
        byClass,
        knownTotal,
        total,
        problems,
        replayProblems,
      },
      unpricedInstruments,
      plans,
      warrants,
      vesting,
      financings,
    }),
  } as const;
}

export type CapTableResult = ReturnType<typeof buildCapTable>;
export type CapTable = Extract<CapTableResult, { ok: true }>["value"];
