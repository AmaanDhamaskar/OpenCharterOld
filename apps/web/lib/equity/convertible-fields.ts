import "server-only";

import { z } from "zod";
import {
  capitalizationRules,
  classIdentity,
  classPrefix,
  maxClauseLength,
  maxPeriods,
  maxRights,
  prefix,
  type ConvertibleKind,
} from "../../components/equity/convertible-fields/contract";
import {
  convertibleTriggers,
  id,
  positiveMoney,
  proRata,
} from "./issuance-builders/terms";

const terms = z.strictObject({
  kind: z.enum(["safe", "note"]),
  investment_amount: positiveMoney,
  seniority: z.int().min(1).max(2_147_483_647),
  pro_rata: proRata.optional(),
  conversion_triggers: convertibleTriggers,
});

const messages = {
  invalid_input: "Check the convertible issuance terms.",
  invalid_selection: "Choose a conversion class from the current ledger.",
} as const;

export class ConvertibleFieldsError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "ConvertibleFieldsError";
  }
}

type Read = (name: string) => string | undefined;

function invalid(): never {
  throw new ConvertibleFieldsError("invalid_input");
}

const multilineClause =
  /^right\.[0-9]+\.(?:condition|description|capitalization)$/u;

function readFields(form: FormData) {
  const fields = new Map<string, string>();
  let entries = 0;
  let size = 0;
  for (const [name, value] of form.entries()) {
    if (++entries > 2048) invalid();
    if (!name.startsWith(prefix)) continue;
    if (
      name.length > 128 ||
      typeof value !== "string" ||
      value.length > 2 * maxClauseLength ||
      fields.size >= 600
    ) {
      invalid();
    }
    size += name.length + Buffer.byteLength(value, "utf8");
    const key = name.slice(prefix.length);
    if (size > 256 * 1024 || fields.has(key)) invalid();
    // Charge submitted bytes before restoring textarea line breaks.
    const fieldValue = multilineClause.test(key)
      ? value.replace(/\r\n/gu, "\n")
      : value;
    if (fieldValue.length > maxClauseLength) invalid();
    fields.set(key, fieldValue);
  }
  return fields;
}

function readInteger(value: string | undefined, min: number, max: number) {
  if (value === undefined || !/^(0|[1-9][0-9]{0,9})$/u.test(value)) invalid();
  const number = Number(value);
  if (number < min || number > max) invalid();
  return number;
}

function readBoolean(value: string | undefined) {
  if (value === undefined) return undefined;
  if (value === "yes") return true;
  if (value === "no") return false;
  return invalid();
}

function readMechanism(read: Read, kind: ConvertibleKind, currency: string) {
  const cap = read("cap");
  const numerator = read("exitNumerator");
  const denominator = read("exitDenominator");
  const rules = Object.fromEntries(
    capitalizationRules.map(([rule]) => [rule, readBoolean(read(rule))]),
  );
  const common = {
    conversion_discount: read("discount"),
    conversion_valuation_cap:
      cap === undefined ? undefined : { amount: cap, currency },
    conversion_mfn: readBoolean(read("mfn")),
    exit_multiple:
      numerator === undefined && denominator === undefined
        ? undefined
        : { numerator, denominator },
    capitalization_definition: read("capitalization"),
    capitalization_definition_rules: Object.values(rules).some(
      (value) => value !== undefined,
    )
      ? rules
      : undefined,
  };

  if (kind === "safe") {
    return {
      ...common,
      type: "SAFE_CONVERSION",
      conversion_timing: read("timing"),
    };
  }

  const count = readInteger(read("periods"), 0, maxPeriods);
  return {
    ...common,
    type: "CONVERTIBLE_NOTE_CONVERSION",
    interest_rates: Array.from({ length: count }, (_, index) => {
      const period = "rate." + index + ".";
      return {
        rate: read(period + "rate"),
        accrual_start_date: read(period + "start"),
        accrual_end_date: read(period + "end"),
      };
    }),
    day_count_convention: read("dayCount"),
    interest_payout: read("payout"),
    interest_accrual_period: read("accrual"),
    compounding_type: read("compounding"),
  };
}

function readTarget(target: string | undefined, classIds: ReadonlySet<string>) {
  if (target === "future") return { converts_to_future_round: true };
  if (!target?.startsWith(classPrefix)) invalid();
  const identity = target.slice(classPrefix.length);
  let decoded: unknown;
  try {
    decoded = JSON.parse(identity);
  } catch {
    return invalid();
  }
  const stockClass = id.safeParse(decoded);
  if (!stockClass.success || classIdentity(stockClass.data) !== identity) {
    invalid();
  }
  if (!classIds.has(stockClass.data)) {
    throw new ConvertibleFieldsError("invalid_selection");
  }
  return { converts_to_stock_class_id: stockClass.data };
}

function readTrigger(
  read: Read,
  index: number,
  kind: ConvertibleKind,
  currency: string,
  classIds: ReadonlySet<string>,
) {
  const type = read("trigger");
  const common = {
    type,
    trigger_id: "trigger-" + (index + 1),
    nickname: read("nickname"),
    trigger_description: read("description"),
    conversion_right: {
      ...readTarget(read("target"), classIds),
      type: "CONVERTIBLE_CONVERSION_RIGHT",
      conversion_mechanism: readMechanism(read, kind, currency),
    },
  };
  switch (type) {
    case "AUTOMATIC_ON_DATE":
      return { ...common, trigger_date: read("date") };
    case "AUTOMATIC_ON_CONDITION":
    case "ELECTIVE_ON_CONDITION":
      return { ...common, trigger_condition: read("condition") };
    case "ELECTIVE_AT_WILL":
      return common;
    case "ELECTIVE_IN_RANGE": {
      const start_date = read("start");
      const end_date = read("end");
      if (!start_date || !end_date || start_date > end_date) invalid();
      return { ...common, start_date, end_date };
    }
    default:
      return invalid();
  }
}

/** Parse one instrument against class IDs from the caller's verified selection. */
export function parseConvertibleFields(
  form: FormData,
  kind: ConvertibleKind,
  classIds: ReadonlySet<string>,
) {
  const fields = readFields(form);
  const take: Read = (name) => {
    const value = fields.get(name);
    fields.delete(name);
    return value === "" ? undefined : value;
  };
  const currency = take("currency");
  if (take("kind") !== kind || currency === undefined) invalid();
  const count = readInteger(take("rights"), 1, maxRights);
  const result = terms.safeParse({
    kind,
    investment_amount: { amount: take("amount"), currency },
    seniority: readInteger(take("seniority"), 1, 2_147_483_647),
    pro_rata: take("proRata"),
    conversion_triggers: Array.from({ length: count }, (_, index) =>
      readTrigger(
        (name) => take("right." + index + "." + name),
        index,
        kind,
        currency,
        classIds,
      ),
    ),
  });
  if (!result.success || fields.size > 0) invalid();
  return result.data;
}
