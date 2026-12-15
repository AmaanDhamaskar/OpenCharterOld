import "server-only";

import { z } from "zod";

export const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value === value.trim());
export const text = z
  .string()
  .max(4096)
  .refine((value) => value.trim().length > 0);
export const date = z.iso.date().refine((value) => !value.startsWith("0000-"));

const amount = z
  .string()
  .max(128)
  .regex(/^\+?[0-9]+(?:\.[0-9]{1,10})?$/u);
const nonzero = (value: string) => /[1-9]/u.test(value);
export const quantity = amount
  .regex(/^\+?[0-9]+(?:\.0{1,10})?$/u)
  .refine(nonzero);
const currency = z.string().regex(/^[A-Z]{3}$/u);
export const money = z.strictObject({ amount, currency });
export const positiveMoney = money.extend({ amount: amount.refine(nonzero) });

export function distinct(values: readonly string[]) {
  return new Set(values).size === values.length;
}

const fraction = z.string().regex(/^(?:0(?:\.[0-9]{1,10})?|1(?:\.0{1,10})?)$/u);
export const proRata = fraction;
const exitMultiple = z.strictObject({
  numerator: amount.refine(nonzero),
  denominator: amount.refine(nonzero),
});
const capitalizationRules = z.strictObject({
  include_outstanding_shares: z.boolean(),
  include_outstanding_options: z.boolean(),
  include_outstanding_unissued_options: z.boolean(),
  include_this_security: z.boolean(),
  include_other_converting_securities: z.boolean(),
  include_option_pool_topup_for_promised_options: z.boolean(),
  include_additional_option_pool_topup: z.boolean(),
  include_new_money: z.boolean(),
});
const conversionTerms = {
  conversion_discount: fraction
    .refine((value) => !value.startsWith("1"))
    .optional(),
  conversion_valuation_cap: positiveMoney.optional(),
  exit_multiple: exitMultiple.optional(),
  capitalization_definition: text.optional(),
  capitalization_definition_rules: capitalizationRules.optional(),
};

const safeMechanism = z
  .strictObject({
    ...conversionTerms,
    type: z.literal("SAFE_CONVERSION"),
    conversion_mfn: z.boolean(),
    conversion_timing: z.enum(["PRE_MONEY", "POST_MONEY"]).optional(),
  })
  .refine(
    (terms) =>
      terms.conversion_valuation_cap === undefined ||
      terms.conversion_timing !== undefined,
  );

const interestRate = z
  .strictObject({
    rate: fraction,
    accrual_start_date: date,
    accrual_end_date: date.optional(),
  })
  .refine(
    (rate) =>
      rate.accrual_end_date === undefined ||
      rate.accrual_start_date <= rate.accrual_end_date,
  );
const noteMechanism = z.strictObject({
  ...conversionTerms,
  type: z.literal("CONVERTIBLE_NOTE_CONVERSION"),
  interest_rates: z
    .array(interestRate)
    .max(12)
    .refine((rates) =>
      rates.every((rate, index) => {
        const previous = rates[index - 1];
        return (
          !previous ||
          (previous.accrual_start_date < rate.accrual_start_date &&
            (previous.accrual_end_date === undefined ||
              previous.accrual_end_date < rate.accrual_start_date))
        );
      }),
    ),
  day_count_convention: z.enum(["ACTUAL_365", "ACTUAL_360"]),
  interest_payout: z.enum(["DEFERRED", "CASH"]),
  interest_accrual_period: z.enum([
    "DAILY",
    "MONTHLY",
    "QUARTERLY",
    "SEMI_ANNUAL",
    "ANNUAL",
  ]),
  compounding_type: z.enum(["COMPOUNDING", "SIMPLE"]),
  conversion_mfn: z.boolean().optional(),
});

const atWill = { type: z.literal("ELECTIVE_AT_WILL") };
const inRange = {
  type: z.literal("ELECTIVE_IN_RANGE"),
  start_date: date,
  end_date: date,
};
const triggerDetails = {
  trigger_id: id,
  nickname: text.optional(),
  trigger_description: text.optional(),
};

export const warrantTrigger = z.discriminatedUnion("type", [
  z.strictObject({ ...triggerDetails, ...atWill }),
  z.strictObject({ ...triggerDetails, ...inRange }),
]);

const convertibleRight = z
  .strictObject({
    type: z.literal("CONVERTIBLE_CONVERSION_RIGHT"),
    converts_to_stock_class_id: id.optional(),
    converts_to_future_round: z.boolean().optional(),
    conversion_mechanism: z.discriminatedUnion("type", [
      safeMechanism,
      noteMechanism,
    ]),
  })
  .refine(
    (right) =>
      (right.converts_to_stock_class_id !== undefined) !==
      (right.converts_to_future_round === true),
  );
const convertibleTriggerFields = {
  ...triggerDetails,
  conversion_right: convertibleRight,
};
export const convertibleTriggers = z
  .array(
    z.discriminatedUnion("type", [
      z.strictObject({ ...convertibleTriggerFields, ...atWill }),
      z.strictObject({ ...convertibleTriggerFields, ...inRange }),
      z.strictObject({
        ...convertibleTriggerFields,
        type: z.literal("AUTOMATIC_ON_DATE"),
        trigger_date: date,
      }),
      z.strictObject({
        ...convertibleTriggerFields,
        type: z.enum(["AUTOMATIC_ON_CONDITION", "ELECTIVE_ON_CONDITION"]),
        trigger_condition: text,
      }),
    ]),
  )
  .min(1)
  .max(8)
  .refine((triggers) => distinct(triggers.map(({ trigger_id }) => trigger_id)));
