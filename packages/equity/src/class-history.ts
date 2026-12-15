import { ExactValue } from "./exact-value.ts";
import { effectiveDate } from "./ocf/object-relationships.ts";
import { buildOcfIndex } from "./ocf/reference-index.ts";
import {
  recordField,
  recordList,
  textField,
} from "./ocf/relationship-types.ts";
import type {
  JsonFields,
  OcfObjectId,
  OcfRecord,
} from "./ocf/relationship-types.ts";
import { isDate } from "./ocf/schema-formats.ts";

export type ClassHistoryCutoff =
  | { readonly date: string }
  | { readonly transactionId: string; readonly boundary: "before" | "after" };

type Effective<T> = T & {
  readonly sourceId: OcfObjectId;
  readonly effectiveDate: string | undefined;
};

type Authorization = Effective<
  | { readonly kind: "unknown" | "not-applicable" | "unlimited" }
  | { readonly kind: "limited"; readonly shares: ExactValue }
>;

const conversionRounding = {
  CEILING: "ceil",
  FLOOR: "floor",
  NORMAL: "half-away-from-zero",
} as const;

type ConversionMechanism = Effective<{
  readonly ratio: ExactValue;
  readonly rounding: (typeof conversionRounding)[keyof typeof conversionRounding];
  readonly original: JsonFields;
}>;

type ConversionRight = {
  readonly targetClassId: string | undefined;
  readonly futureRound: boolean | undefined;
  readonly mechanism: ConversionMechanism;
};

type Split = Effective<{
  readonly stockClassId: string;
  readonly ratio: ExactValue;
  readonly direction: "forward" | "reverse" | "unchanged";
  readonly rounding: "unspecified";
}>;

type Conversion =
  | { readonly kind: "resolved"; readonly mechanism: ConversionMechanism }
  | {
      readonly kind:
        | "source-unavailable"
        | "target-unavailable"
        | "no-explicit-right"
        | "ambiguous-right"
        | "ambiguous-adjustment";
    };

type Change<T> = { readonly index: number; readonly value: T };

const failures = {
  invalid_authorization: "Authorized shares must be nonnegative.",
  invalid_ratio: "Both ratio factors must be positive.",
  numeric_limit: "An equity term exceeds the exact arithmetic limits.",
} as const;

class InvalidTerm extends Error {
  readonly code: keyof typeof failures;
  readonly sourceId: OcfObjectId;

  constructor(code: keyof typeof failures, source: OcfRecord) {
    super(failures[code]);
    this.code = code;
    this.sourceId = source.id;
  }
}

function sourced<T extends object>(source: OcfRecord, value: T): Effective<T> {
  return Object.freeze({
    ...value,
    sourceId: source.id,
    effectiveDate: effectiveDate(source),
  });
}

function decimal(source: OcfRecord, value: string): ExactValue {
  try {
    return ExactValue.fromDecimal(value);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new InvalidTerm("numeric_limit", source);
  }
}

function authorization(source: OcfRecord, field: string): Authorization {
  const original = textField(source, field);
  switch (original) {
    case undefined:
      return sourced(source, { kind: "unknown" });
    case "NOT APPLICABLE":
      return sourced(source, { kind: "not-applicable" });
    case "UNLIMITED":
      return sourced(source, { kind: "unlimited" });
    default: {
      const shares = decimal(source, original);
      if (shares.numerator < 0n)
        throw new InvalidTerm("invalid_authorization", source);
      return sourced(source, { kind: "limited", shares });
    }
  }
}

function ratio(source: OcfRecord, original: JsonFields): ExactValue {
  const numerator = decimal(source, textField(original, "numerator")!);
  const denominator = decimal(source, textField(original, "denominator")!);
  if (numerator.numerator <= 0n || denominator.numerator <= 0n)
    throw new InvalidTerm("invalid_ratio", source);
  return numerator.divide(denominator);
}

function mechanism(
  source: OcfRecord,
  original: JsonFields,
): ConversionMechanism {
  const rounding = textField(
    original,
    "rounding_type",
  ) as keyof typeof conversionRounding;
  return sourced(source, {
    ratio: ratio(source, recordField(original, "ratio")!),
    rounding: conversionRounding[rounding],
    original,
  });
}

function classTerms(source: OcfRecord) {
  const rights = Object.freeze(
    recordList(source, "conversion_rights").map((right): ConversionRight =>
      Object.freeze({
        targetClassId: textField(right, "converts_to_stock_class_id"),
        futureRound: right.converts_to_future_round as boolean | undefined,
        mechanism: mechanism(
          source,
          recordField(right, "conversion_mechanism")!,
        ),
      }),
    ),
  );
  const rightsByTarget = new Map<string, ConversionRight | null>();
  for (const right of rights) {
    const target = right.targetClassId;
    if (target !== undefined)
      rightsByTarget.set(target, rightsByTarget.has(target) ? null : right);
  }
  return {
    source,
    date: effectiveDate(source),
    initialAuthorization: authorization(source, "initial_shares_authorized"),
    rights,
    rightsByTarget,
    authorizationChanges: [] as Change<Authorization>[],
    ratioChanges: [] as Change<ConversionMechanism>[],
  };
}

function upperBound(
  length: number,
  includes: (index: number) => boolean,
): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (includes(middle)) low = middle + 1;
    else high = middle;
  }
  return low;
}

function lastChange<T>(
  changes: readonly Change<T>[],
  index: number,
): T | undefined {
  const end = upperBound(
    changes.length,
    (position) => changes[position].index <= index,
  );
  return changes[end - 1]?.value;
}

type OcfSnapshot = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];

function indexClassTerms(snapshot: OcfSnapshot, asOf: string) {
  const issuer = snapshot.issuer;
  const issuerDate = issuer && effectiveDate(issuer);
  const issuerInitial =
    issuer && authorization(issuer, "initial_shares_authorized");
  const issuerChanges: Change<Authorization>[] = [];
  const classes = new Map<string, ReturnType<typeof classTerms>>();
  const splits = new Map<string, Split>();
  const transactionIndices = new Map<string, number>();
  const transactions = snapshot.transactions;

  if (issuer) {
    for (const record of snapshot.records) {
      if (record.object_type === "STOCK_CLASS")
        classes.set(record.id, classTerms(record));
    }
  }
  for (const [index, transaction] of transactions.entries()) {
    transactionIndices.set(transaction.id, index);
    switch (transaction.object_type) {
      case "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT":
        issuerChanges.push({
          index,
          value: authorization(transaction, "new_shares_authorized"),
        });
        break;
      case "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT": {
        const terms = classes.get(textField(transaction, "stock_class_id")!)!;
        terms.authorizationChanges.push({
          index,
          value: authorization(transaction, "new_shares_authorized"),
        });
        break;
      }
      case "TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT": {
        const terms = classes.get(textField(transaction, "stock_class_id")!)!;
        terms.ratioChanges.push({
          index,
          value: mechanism(
            transaction,
            recordField(transaction, "new_ratio_conversion_mechanism")!,
          ),
        });
        break;
      }
      case "TX_STOCK_CLASS_SPLIT": {
        const multiplier = ratio(
          transaction,
          recordField(transaction, "split_ratio")!,
        );
        const { numerator, denominator } = multiplier;
        const direction =
          numerator > denominator
            ? "forward"
            : numerator < denominator
              ? "reverse"
              : "unchanged";
        splits.set(
          transaction.id,
          sourced(transaction, {
            stockClassId: textField(transaction, "stock_class_id")!,
            ratio: multiplier,
            direction,
            rounding: "unspecified",
          }),
        );
        break;
      }
    }
  }

  function position(cutoff: ClassHistoryCutoff | undefined) {
    if (cutoff === undefined)
      return { date: asOf, index: transactions.length - 1 };
    if ("transactionId" in cutoff) {
      const index = transactionIndices.get(cutoff.transactionId);
      if (
        index === undefined ||
        (cutoff.boundary !== "before" && cutoff.boundary !== "after")
      )
        throw new RangeError(
          "Expected a visible transaction and a replay boundary.",
        );
      return {
        date: transactions[index].date,
        index: cutoff.boundary === "before" ? index - 1 : index,
      };
    }
    const { date } = cutoff;
    if (
      typeof date !== "string" ||
      date.length !== 10 ||
      !isDate(date) ||
      date > asOf
    )
      throw new RangeError(
        "Expected a civil date within the class history cutoff.",
      );
    return {
      date,
      index:
        upperBound(
          transactions.length,
          (index) => transactions[index].date <= date,
        ) - 1,
    };
  }

  function visibleClass(id: string, date: string) {
    const terms = classes.get(id);
    if (!issuerDate || issuerDate > date || (terms?.date && terms.date > date))
      return;
    return terms;
  }

  return Object.freeze({
    asOf,
    snapshot,
    issuerAt(cutoff?: ClassHistoryCutoff): Authorization | undefined {
      const { date, index } = position(cutoff);
      if (issuerDate && issuerDate <= date)
        return lastChange(issuerChanges, index) ?? issuerInitial;
    },
    stockClassAt(id: string, cutoff?: ClassHistoryCutoff) {
      const { date, index } = position(cutoff);
      const terms = visibleClass(id, date);
      if (!terms) return;
      return Object.freeze({
        source: terms.source,
        authorization:
          lastChange(terms.authorizationChanges, index) ??
          terms.initialAuthorization,
        initialConversionRights: terms.rights,
        ratioAdjustment: lastChange(terms.ratioChanges, index),
      });
    },
    conversionAt(
      sourceClassId: string,
      targetClassId: string,
      cutoff?: ClassHistoryCutoff,
    ): Conversion {
      const { date, index } = position(cutoff);
      const source = visibleClass(sourceClassId, date);
      if (!source) return { kind: "source-unavailable" };
      if (!visibleClass(targetClassId, date))
        return { kind: "target-unavailable" };
      const right = source.rightsByTarget.get(targetClassId);
      if (right === undefined || sourceClassId === targetClassId)
        return { kind: "no-explicit-right" };
      if (right === null) return { kind: "ambiguous-right" };
      const adjustment = lastChange(source.ratioChanges, index);
      if (adjustment && source.rights.length > 1)
        return { kind: "ambiguous-adjustment" };
      return { kind: "resolved", mechanism: adjustment ?? right.mechanism };
    },
    splitById(id: string): Split | undefined {
      return splits.get(id);
    },
  });
}

/** Build class and issuer terms for one authorized OCF ledger revision. */
export function buildClassHistory(input: unknown, asOf: string) {
  const result = buildOcfIndex(input, asOf);
  if (!result.ok) return result;
  try {
    return { ok: true, value: indexClassTerms(result.value, asOf) } as const;
  } catch (error) {
    if (!(error instanceof InvalidTerm)) throw error;
    return {
      ok: false,
      code: error.code,
      message: error.message,
      sourceId: error.sourceId,
    } as const;
  }
}
