import "server-only";

import { personSchema } from "@opencharter/core";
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
  .transform(Number);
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

export function readSetupInput(
  kind: SetupKind,
  form: FormData,
  issuerId?: string,
) {
  const fields = new Map<string, FormDataEntryValue[]>();
  for (const [key, value] of form) {
    if (key.startsWith("$ACTION_")) continue;
    const values = fields.get(key) ?? [];
    if (values.length === 32) throw new Error("Invalid setup field.");
    values.push(value);
    fields.set(key, values);
  }

  function take(key: string) {
    const values = fields.get(key) ?? [];
    fields.delete(key);
    return values;
  }

  function read(key: string, schema = required) {
    const [value, ...extra] = take(key);
    return schema.parse(extra.length ? undefined : value);
  }

  function optional(key: string) {
    const [value, ...extra] = take(key);
    if (extra.length) throw new Error("Invalid setup field.");
    return text.parse(value ?? "") || undefined;
  }

  function approvals() {
    const board = optional("boardDate");
    const stockholder = optional("stockholderDate");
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
      const subdivision = optional("subdivision");
      const authorized = optional("authorized");
      record = {
        object_type: "ISSUER",
        id,
        legal_name: read("name"),
        formation_date: read("date"),
        country_of_formation: read("country"),
        ...(subdivision && { country_subdivision_of_formation: subdivision }),
        ...(authorized && { initial_shares_authorized: authorized }),
      };
      break;
    }
    case "stakeholder": {
      const source = z
        .enum(["manual", ...profileKind.options])
        .parse(read("source"));
      const name = source === "manual" ? read("name") : "";
      if (source !== "manual") {
        profile = {
          kind: source,
          id: personSchema.shape.id.parse(read("profileId")),
          updatedAt: personSchema.shape.updated_at.parse(
            read("profileVersion"),
          ),
        };
      }
      record = {
        object_type: "STAKEHOLDER",
        id,
        name: { legal_name: name },
        stakeholder_type:
          source === "manual"
            ? holderKind.parse(read("holderKind"))
            : source === "person"
              ? "INDIVIDUAL"
              : "INSTITUTION",
      };
      break;
    }
    case "class": {
      const preference = optional("preference");
      const participation = optional("participation");
      const classType = stockKind.parse(read("classKind"));
      if (classType === "COMMON" && (preference || participation))
        throw new Error("Invalid common stock terms.");
      record = {
        object_type: "STOCK_CLASS",
        id,
        name: read("name"),
        class_type: classType,
        default_id_prefix: read("prefix"),
        initial_shares_authorized: read("authorized"),
        votes_per_share: read("votes"),
        seniority: read("seniority"),
        ...(preference && { liquidation_preference_multiple: preference }),
        ...(participation && { participation_cap_multiple: participation }),
        ...approvals(),
      };
      break;
    }
    case "plan":
      record = {
        object_type: "STOCK_PLAN",
        id,
        plan_name: read("name"),
        initial_shares_reserved: read("reserved"),
        stock_class_ids: z
          .array(required)
          .min(1)
          .max(32)
          .parse(take("classes")),
        ...approvals(),
      };
      break;
    case "valuation": {
      const provider = optional("provider");
      record = {
        object_type: "VALUATION",
        id,
        valuation_type: "409A",
        stock_class_id: read("stockClass"),
        effective_date: read("date"),
        price_per_share: {
          amount: read("price"),
          currency: read("currency"),
        },
        ...(provider && { provider }),
        ...approvals(),
      };
      break;
    }
    case "issuer-authorization":
      record = {
        object_type: "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT",
        id,
        issuer_id: required.parse(issuerId),
        date: read("date"),
        new_shares_authorized: read("authorized"),
        ...approvals(),
      };
      break;
    case "class-authorization":
      record = {
        object_type: "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT",
        id,
        stock_class_id: read("stockClass"),
        date: read("date"),
        new_shares_authorized: read("authorized"),
        ...approvals(),
      };
      break;
    case "stock-vesting": {
      const startId = randomUUID();
      const installmentId = randomUUID();
      const length = integer.parse(read("period"));
      const occurrences = integer.parse(read("occurrences"));
      const cliff = optional("cliffInstallment");
      const period = {
        length,
        occurrences,
        ...(cliff && { cliff_installment: integer.parse(cliff) }),
      };
      const unit = z.enum(["DAYS", "MONTHS"]).parse(read("unit"));
      record = {
        object_type: "VESTING_TERMS",
        id,
        name: read("name"),
        description: read("description"),
        allocation_type: allocation.parse(read("allocation")),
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
                      day_of_month: z
                        .literal("VESTING_START_DAY_OR_LAST_DAY_OF_MONTH")
                        .parse(read("monthDay")),
                      ...period,
                    },
            },
          },
        ],
      };
      break;
    }
    case "option-vesting": {
      const unit = periodKind.parse(read("unit"));
      const cliffLength = optional("cliffLength");
      const cliffUnit = optional("cliffUnit");
      const cliffPercentage = optional("cliffPercentage");
      const cliff =
        cliffLength || cliffUnit || cliffPercentage
          ? {
              length: integer.parse(cliffLength),
              period_type: periodKind.parse(cliffUnit),
              percentage: required.parse(cliffPercentage),
            }
          : undefined;
      record = {
        object_type: "VESTING_TERMS",
        id,
        comments: [read("name")],
        statements: [
          {
            order: 1,
            percentage: "1",
            schedule: {
              period: integer.parse(read("period")),
              occurrences: integer.parse(read("occurrences")),
              period_type: unit,
              ...(unit === "MONTHS" && {
                vesting_day_of_month: optionDay.parse(read("monthDay")),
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
