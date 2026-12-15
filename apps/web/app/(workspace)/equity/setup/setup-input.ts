import "server-only";

import { civilDateSchema, personSchema } from "@opencharter/core";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { EquitySetupRecord } from "../../../../lib/equity/setup-builders";

export type SetupKind =
  | "issuer"
  | "stakeholder"
  | "class"
  | "plan"
  | "stock-vesting"
  | "option-vesting"
  | "valuation"
  | "issuer-authorization"
  | "class-authorization";

const text = z.string().max(512);
const required = text.refine((value) => value.trim() !== "");
const integer = z
  .string()
  .regex(/^[0-9]{1,4}$/u)
  .transform(Number)
  .pipe(z.int().min(0).max(1_000));
const installmentCount = integer.pipe(z.int().min(1));
const decimalText = z.string().max(128);
const decimal = decimalText.regex(/^\+?\d+(?:\.\d{1,10})?$/u);
const wholeShares = decimal.regex(/^\+?\d+(?:\.0{1,10})?$/u);
const authorization = z.union([
  decimal,
  z.enum(["UNLIMITED", "NOT APPLICABLE"]),
]);
const countryCode = z.string().regex(/^[A-Z]{2}$/u);
const subdivisionCode = z.string().regex(/^[A-Z0-9]{1,3}$/u);
const currencyCode = z.string().regex(/^[A-Z]{3}$/u);
const fraction = decimal.regex(/^\+?0*(?:0(?:\.\d{1,10})?|1(?:\.0{1,10})?)$/u);
const profileKind = z.enum(["person", "organization"]);
const stockKind = z.enum(["COMMON", "PREFERRED"]);
const holderKind = z.enum(["INDIVIDUAL", "INSTITUTION"]);
const periodKind = z.enum(["DAYS", "MONTHS", "YEARS"]);
const allocation = z.enum([
  "CUMULATIVE_ROUNDING",
  "CUMULATIVE_ROUND_DOWN",
  "FRONT_LOADED",
  "BACK_LOADED",
  "FRONT_LOADED_TO_SINGLE_TRANCHE",
  "BACK_LOADED_TO_SINGLE_TRANCHE",
  "FRACTIONAL",
]);
const optionDay = z.enum([
  "VESTING_START_DAY",
  "FIRST_DAY_OF_MONTH",
  "LAST_DAY_OF_MONTH",
  "VESTING_START_DAY_MINUS_ONE",
]);

export type ProfileLookup = {
  kind: z.infer<typeof profileKind>;
  id: string;
  updatedAt: string;
};

const fieldMessages: Readonly<Record<string, string>> = {
  name: "Enter a name of up to 512 characters.",
  description: "Enter a description of up to 512 characters.",
  date: "Enter a valid calendar date.",
  boardDate: "Enter a valid board approval date.",
  stockholderDate: "Enter a valid stockholder approval date.",
  country: "Enter a two-letter uppercase country code.",
  subdivision: "Enter one to three uppercase letters or digits.",
  currency: "Enter a three-letter uppercase currency code.",
  authorized: "Enter a share amount with up to 10 decimal places.",
  reserved: "Enter a whole number of shares.",
  seniority: "Enter a nonnegative seniority with up to 10 decimal places.",
  votes: "Enter a nonnegative vote amount with up to 10 decimal places.",
  price: "Enter a nonnegative price with up to 10 decimal places.",
  preference: "Enter a nonnegative preference with up to 10 decimal places.",
  participation: "Enter a nonnegative cap with up to 10 decimal places.",
  occurrences: "Enter a whole number of installments from 1 through 1,000.",
  period: "Enter a whole interval from 0 through 1,000.",
  cliffInstallment: "Enter a whole cliff installment from 0 through 1,000.",
  cliffLength: "Enter a whole cliff length from 0 through 1,000.",
  cliffPercentage:
    "Enter a fraction from 0 through 1 with up to 10 decimal places.",
  unit: "Choose a supported installment time unit.",
  monthDay: "Choose a supported monthly vesting day.",
  cliffUnit: "Choose a supported cliff time unit.",
  source: "Choose a name source.",
  profileId: "Choose a current directory profile.",
  allocation: "Choose a supported share allocation.",
  classKind: "Choose Common or Preferred.",
  holderKind: "Choose Individual or Institution.",
  prefix: "Enter a security ID prefix of up to 128 characters.",
};

export class SetupInputError extends Error {
  constructor(
    readonly field: string,
    message = fieldMessages[field] ?? "Enter a value of up to 512 characters.",
  ) {
    super(message);
  }
}

function parseField<T>(
  key: string,
  schema: z.ZodType<T>,
  value: unknown,
  message?: string,
) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new SetupInputError(key, message);
  return parsed.data;
}

export function readSetupInput(
  kind: SetupKind,
  form: FormData,
  issuerId?: string,
  postedClasses: ReadonlyMap<string, string> = new Map(),
) {
  const fields = new Map<string, FormDataEntryValue[]>();
  for (const [key, value] of form) {
    if (key.startsWith("$ACTION_")) continue;
    const values = fields.get(key) ?? [];
    if (values.length === 32) {
      if (key === "classes")
        throw new SetupInputError(
          key,
          "Choose at most 32 posted stock classes.",
        );
      throw new Error("Invalid setup field.");
    }
    values.push(value);
    fields.set(key, values);
  }

  function take(key: string) {
    const values = fields.get(key) ?? [];
    fields.delete(key);
    return values;
  }

  function read<T>(key: string, schema: z.ZodType<T>, message?: string) {
    const [value, ...extra] = take(key);
    return parseField(key, schema, extra.length ? undefined : value, message);
  }

  function optional<T>(key: string, schema: z.ZodType<T>, message?: string) {
    const [value, ...extra] = take(key);
    if (extra.length) throw new SetupInputError(key, message);
    return value === "" || value === undefined
      ? undefined
      : parseField(key, schema, value, message);
  }

  function classId(key: string, value: FormDataEntryValue | undefined) {
    if (typeof value === "string") {
      const id = postedClasses.get(value);
      if (id !== undefined) return id;
    }
    throw new SetupInputError(
      key,
      "Choose a class from the current posted ledger.",
    );
  }

  function approvals() {
    const board = optional("boardDate", civilDateSchema);
    const stockholder = optional("stockholderDate", civilDateSchema);
    return {
      ...(board && { board_approval_date: board }),
      ...(stockholder && { stockholder_approval_date: stockholder }),
    };
  }

  const id = randomUUID();
  let record: EquitySetupRecord;
  let profile: ProfileLookup | undefined;
  switch (kind) {
    case "issuer": {
      const subdivision = optional("subdivision", subdivisionCode);
      const authorized = optional(
        "authorized",
        authorization,
        "Enter a share amount with up to 10 decimal places, UNLIMITED, or NOT APPLICABLE.",
      );
      record = {
        object_type: "ISSUER",
        id,
        legal_name: read("name", required),
        formation_date: read("date", civilDateSchema),
        country_of_formation: read("country", countryCode),
        ...(subdivision && { country_subdivision_of_formation: subdivision }),
        ...(authorized && { initial_shares_authorized: authorized }),
      };
      break;
    }
    case "stakeholder": {
      const source = read("source", z.enum(["manual", ...profileKind.options]));
      const name = source === "manual" ? read("name", required) : "";
      if (source !== "manual") {
        profile = {
          kind: source,
          id: read("profileId", personSchema.shape.id),
          updatedAt: read(
            "profileVersion",
            personSchema.shape.updated_at,
            "Choose a current directory profile.",
          ),
        };
      }
      record = {
        object_type: "STAKEHOLDER",
        id,
        name: { legal_name: name },
        stakeholder_type:
          source === "manual"
            ? read("holderKind", holderKind)
            : source === "person"
              ? "INDIVIDUAL"
              : "INSTITUTION",
      };
      break;
    }
    case "class": {
      const preference = optional("preference", decimal);
      const participation = optional("participation", decimal);
      const classType = read("classKind", stockKind);
      if (classType === "COMMON" && (preference || participation))
        throw new SetupInputError(
          "classKind",
          "Choose Preferred to enter a liquidation preference or participation cap.",
        );
      record = {
        object_type: "STOCK_CLASS",
        id,
        name: read("name", required),
        class_type: classType,
        default_id_prefix: read("prefix", required.pipe(z.string().max(128))),
        initial_shares_authorized: read(
          "authorized",
          authorization,
          "Enter a share amount with up to 10 decimal places, UNLIMITED, or NOT APPLICABLE.",
        ),
        votes_per_share: read("votes", decimal),
        seniority: read("seniority", decimal),
        ...(preference && { liquidation_preference_multiple: preference }),
        ...(participation && { participation_cap_multiple: participation }),
        ...approvals(),
      };
      break;
    }
    case "plan": {
      const choices = take("classes");
      if (!choices.length || new Set(choices).size !== choices.length)
        throw new SetupInputError(
          "classes",
          "Choose one or more distinct posted stock classes.",
        );
      record = {
        object_type: "STOCK_PLAN",
        id,
        plan_name: read("name", required),
        initial_shares_reserved: read("reserved", wholeShares),
        stock_class_ids: choices.map((value) => classId("classes", value)),
        ...approvals(),
      };
      break;
    }
    case "valuation": {
      const provider = optional("provider", text);
      record = {
        object_type: "VALUATION",
        id,
        valuation_type: "409A",
        stock_class_id: classId("stockClass", read("stockClass", required)),
        effective_date: read("date", civilDateSchema),
        price_per_share: {
          amount: read("price", decimal),
          currency: read("currency", currencyCode),
        },
        ...(provider && { provider }),
        ...approvals(),
      };
      break;
    }
    case "issuer-authorization":
      if (issuerId === undefined) throw new Error("Issuer not available.");
      record = {
        object_type: "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT",
        id,
        issuer_id: issuerId,
        date: read("date", civilDateSchema),
        new_shares_authorized: read("authorized", decimal),
        ...approvals(),
      };
      break;
    case "class-authorization":
      record = {
        object_type: "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT",
        id,
        stock_class_id: classId("stockClass", read("stockClass", required)),
        date: read("date", civilDateSchema),
        new_shares_authorized: read("authorized", decimal),
        ...approvals(),
      };
      break;
    case "stock-vesting": {
      const startId = randomUUID();
      const installmentId = randomUUID();
      const length = read("period", integer);
      const occurrences = read("occurrences", installmentCount);
      const cliff = optional("cliffInstallment", integer);
      if (cliff !== undefined && cliff > occurrences)
        throw new SetupInputError(
          "cliffInstallment",
          "The cliff installment cannot exceed the number of installments.",
        );
      if (length === 0 && occurrences > 1)
        throw new SetupInputError(
          "period",
          "Use an interval of at least 1 for multiple installments.",
        );
      const period = {
        length,
        occurrences,
        ...(cliff !== undefined && { cliff_installment: cliff }),
      };
      const unit = read("unit", z.enum(["DAYS", "MONTHS"]));
      record = {
        object_type: "VESTING_TERMS",
        id,
        name: read("name", required),
        description: read("description", required),
        allocation_type: read("allocation", allocation),
        vesting_conditions: [
          {
            id: startId,
            quantity: "0",
            next_condition_ids: [installmentId],
            trigger: { type: "VESTING_START_DATE" },
          },
          {
            id: installmentId,
            portion: { numerator: "1", denominator: "1" },
            next_condition_ids: [],
            trigger: {
              type: "VESTING_SCHEDULE_RELATIVE",
              relative_to_condition_id: startId,
              period:
                unit === "DAYS"
                  ? { type: "DAYS", ...period }
                  : {
                      type: "MONTHS",
                      day_of_month: read(
                        "monthDay",
                        z.literal("VESTING_START_DAY_OR_LAST_DAY_OF_MONTH"),
                      ),
                      ...period,
                    },
            },
          },
        ],
      };
      break;
    }
    case "option-vesting": {
      const unit = read("unit", periodKind);
      const hasCliff = ["cliffLength", "cliffUnit", "cliffPercentage"].some(
        (key) => fields.has(key),
      );
      const cliff = hasCliff
        ? {
            length: read("cliffLength", integer),
            period_type: read("cliffUnit", periodKind),
            percentage: read("cliffPercentage", fraction),
          }
        : undefined;
      record = {
        object_type: "VESTING_TERMS",
        id,
        comments: [read("name", required)],
        statements: [
          {
            order: 1,
            percentage: "1",
            schedule: {
              period: read("period", integer),
              occurrences: read("occurrences", installmentCount),
              period_type: unit,
              ...(unit === "MONTHS" && {
                vesting_day_of_month: read("monthDay", optionDay),
              }),
              ...(cliff && { cliff }),
            },
          },
        ],
      };
      break;
    }
  }
  if (fields.size) throw new Error("Invalid setup field.");
  return { record, profile };
}
