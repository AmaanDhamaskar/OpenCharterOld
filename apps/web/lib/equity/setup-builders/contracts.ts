import "server-only";

import { z } from "zod";

export const SETUP_BATCH_LIMIT = 64;
const listLimit = 32;
const text = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => value.trim() !== "");
const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim() !== "");
// Posted references retain the exact identifier accepted by the OCF validator.
const postedId = z.string().min(1);
const date = z.string().length(10);
const decimalText = z.string().max(128);
const decimal = decimalText.regex(/^\+?\d+(?:\.\d{1,10})?$/u);
const positiveDecimal = decimal.refine((value) => /[1-9]/u.test(value));
const wholeShares = decimal.regex(/^\+?\d+(?:\.0{1,10})?$/u);
const authorizationChoice = z.enum(["NOT APPLICABLE", "UNLIMITED"]);
const authorization = z.union([decimal, authorizationChoice]);
const money = z.strictObject({
  amount: decimal,
  currency: z.string().length(3),
});

const identity = {
  id,
  comments: z.array(text).max(8).optional(),
};
const approvals = {
  board_approval_date: date.optional(),
  stockholder_approval_date: date.optional(),
};
const transaction = { ...identity, date };

const conversionRight = z.strictObject({
  type: z.literal("STOCK_CLASS_CONVERSION_RIGHT"),
  converts_to_stock_class_id: postedId.optional(),
  converts_to_future_round: z.boolean().optional(),
  conversion_mechanism: z.strictObject({
    type: z.literal("RATIO_CONVERSION"),
    conversion_price: money,
    ratio: z.strictObject({
      numerator: positiveDecimal,
      denominator: positiveDecimal,
    }),
    rounding_type: z.enum(["CEILING", "FLOOR", "NORMAL"]),
  }),
});

const periodType = z.enum(["DAYS", "MONTHS", "YEARS"]);
const percentagePattern = /^\+?0*(?:0(?:\.\d{1,10})?|1(?:\.0{1,10})?)$/u;
const percentage = decimal.regex(percentagePattern);
const statement = z.strictObject({
  order: z.int().min(1).max(listLimit),
  percentage,
  schedule: z
    .strictObject({
      occurrences: z.int().min(1).max(1_000),
      period: z.int().min(0).max(1_000),
      period_type: periodType,
      vesting_day_of_month: z
        .enum([
          "VESTING_START_DAY",
          "FIRST_DAY_OF_MONTH",
          "LAST_DAY_OF_MONTH",
          "VESTING_START_DAY_MINUS_ONE",
        ])
        .optional(),
      cliff: z
        .strictObject({
          length: z.int().min(0).max(1_000),
          period_type: periodType,
          percentage,
        })
        .optional(),
    })
    .optional(),
  event_condition: z.strictObject({ event_id: id }).optional(),
});

const conditionPeriodFields = {
  length: z.int().min(0).max(1_000),
  occurrences: z.int().min(1).max(1_000),
  cliff_installment: z.int().min(0).max(1_000).optional(),
};
const conditionPeriod = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("DAYS"), ...conditionPeriodFields }),
  z.strictObject({
    type: z.literal("MONTHS"),
    ...conditionPeriodFields,
    day_of_month: z.string().max(38),
  }),
]);
const conditionTrigger = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("VESTING_START_DATE") }),
  z.strictObject({ type: z.literal("VESTING_SCHEDULE_ABSOLUTE"), date }),
  z.strictObject({
    type: z.literal("VESTING_SCHEDULE_RELATIVE"),
    relative_to_condition_id: id,
    period: conditionPeriod,
  }),
]);
const conditionFields = {
  id,
  description: text.optional(),
  trigger: conditionTrigger,
  next_condition_ids: z.array(id).max(listLimit),
};
const condition = z.union([
  z.strictObject({ ...conditionFields, quantity: decimal }),
  z.strictObject({
    ...conditionFields,
    portion: z.strictObject({
      numerator: decimal,
      denominator: positiveDecimal,
      remainder: z.boolean().optional(),
    }),
  }),
]);
const conditionTerms = z.strictObject({
  object_type: z.literal("VESTING_TERMS"),
  ...identity,
  name: text,
  description: text,
  allocation_type: z.enum([
    "CUMULATIVE_ROUNDING",
    "CUMULATIVE_ROUND_DOWN",
    "FRONT_LOADED",
    "BACK_LOADED",
    "FRONT_LOADED_TO_SINGLE_TRANCHE",
    "BACK_LOADED_TO_SINGLE_TRANCHE",
    "FRACTIONAL",
  ]),
  vesting_conditions: z.array(condition).min(2).max(listLimit),
});

// The pinned OCF validator checks the official enumerations and civil dates.
// These contracts bound the input and select the fields exposed for native setup.
const standardSetupRecord = z.discriminatedUnion("object_type", [
  z.strictObject({
    object_type: z.literal("ISSUER"),
    ...identity,
    legal_name: text,
    dba: text.optional(),
    formation_date: date,
    country_of_formation: z.string().length(2),
    country_subdivision_of_formation: text.optional(),
    country_subdivision_name_of_formation: text.optional(),
    initial_shares_authorized: authorization.optional(),
  }),
  z.strictObject({
    object_type: z.literal("STAKEHOLDER"),
    ...identity,
    name: z.strictObject({
      legal_name: text,
      first_name: text.optional(),
      last_name: text.optional(),
    }),
    stakeholder_type: z.enum(["INDIVIDUAL", "INSTITUTION"]),
    issuer_assigned_id: id.optional(),
    current_relationships: z.array(text).max(listLimit).optional(),
    current_status: text.optional(),
  }),
  z.strictObject({
    object_type: z.literal("STOCK_CLASS"),
    ...identity,
    name: text,
    class_type: z.enum(["COMMON", "PREFERRED"]),
    default_id_prefix: id,
    initial_shares_authorized: authorization,
    ...approvals,
    votes_per_share: decimal,
    seniority: decimal,
    par_value: money.optional(),
    price_per_share: money.optional(),
    conversion_rights: z.array(conversionRight).max(listLimit).optional(),
    liquidation_preference_multiple: decimal.optional(),
    participation_cap_multiple: decimal.optional(),
  }),
  z.strictObject({
    object_type: z.literal("STOCK_PLAN"),
    ...identity,
    plan_name: text,
    ...approvals,
    initial_shares_reserved: wholeShares,
    default_cancellation_behavior: text.optional(),
    stock_class_ids: z.array(postedId).min(1).max(listLimit),
  }),
  z.strictObject({
    object_type: z.literal("VESTING_TERMS"),
    ...identity,
    statements: z.array(statement).min(1).max(listLimit),
  }),
  z.strictObject({
    object_type: z.literal("VALUATION"),
    ...identity,
    provider: text.optional(),
    ...approvals,
    price_per_share: money,
    effective_date: date,
    stock_class_id: postedId,
    valuation_type: text,
  }),
  z.strictObject({
    object_type: z.literal("TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT"),
    ...transaction,
    issuer_id: postedId,
    new_shares_authorized: decimal,
    ...approvals,
  }),
  z.strictObject({
    object_type: z.literal("TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT"),
    ...transaction,
    stock_class_id: postedId,
    new_shares_authorized: decimal,
    ...approvals,
  }),
  z.strictObject({
    object_type: z.literal("TX_STOCK_PLAN_POOL_ADJUSTMENT"),
    ...transaction,
    stock_plan_id: id,
    shares_reserved: wholeShares,
    ...approvals,
  }),
  z.strictObject({
    object_type: z.literal("CE_STAKEHOLDER_STATUS"),
    ...transaction,
    stakeholder_id: id,
    new_status: text,
  }),
  z.strictObject({
    object_type: z.literal("CE_STAKEHOLDER_RELATIONSHIP"),
    ...transaction,
    stakeholder_id: id,
    relationship_started: text.optional(),
    relationship_ended: text.optional(),
  }),
]);

export const setupRecord = z.union([standardSetupRecord, conditionTerms]);

export type EquitySetupRecord = z.input<typeof setupRecord>;
