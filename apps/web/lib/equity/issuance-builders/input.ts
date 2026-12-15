import "server-only";

import { z } from "zod";
import {
  convertibleTriggers,
  date,
  distinct,
  id,
  money,
  positiveMoney,
  proRata,
  quantity,
  text,
  warrantTrigger,
} from "./terms";

const reference = {
  id,
  date,
};
const ids = z.array(id).max(128);
const issuance = {
  ...reference,
  security_id: id,
  stakeholder_id: id,
  custom_id: id,
  board_approval_date: date.optional(),
  stockholder_approval_date: date.optional(),
  consideration_text: text.optional(),
  security_law_exemptions: z
    .array(z.strictObject({ description: text, jurisdiction: text }))
    .max(32),
};
const stock = {
  ...issuance,
  stock_class_id: id,
  stock_plan_id: id.optional(),
  share_price: money,
  cost_basis: money.optional(),
  quantity,
  stock_legend_ids: ids,
  vesting_terms_id: id.optional(),
};
const maximumTerminationPeriods = {
  DAYS: 36_600,
  MONTHS: 1_200,
  YEARS: 100,
} as const;
const lastExerciseDay = Date.parse("9999-12-31");
const millisecondsPerDay = 86_400_000;

const terminationWindows = z
  .array(
    z.strictObject({
      reason: z.enum([
        "VOLUNTARY_OTHER",
        "VOLUNTARY_GOOD_CAUSE",
        "VOLUNTARY_RETIREMENT",
        "INVOLUNTARY_OTHER",
        "INVOLUNTARY_DEATH",
        "INVOLUNTARY_DISABILITY",
        "INVOLUNTARY_WITH_CAUSE",
      ]),
      period: z.int().min(0),
      period_type: z.enum(["DAYS", "MONTHS", "YEARS"]),
    }),
  )
  .max(7)
  .refine((windows) => distinct(windows.map(({ reason }) => reason)));
const convertible = {
  ...issuance,
  investment_amount: positiveMoney,
  seniority: z.int().min(1).max(2_147_483_647),
  pro_rata: proRata.optional(),
  conversion_triggers: convertibleTriggers,
};

const issuanceInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...stock,
    kind: z.enum(["common", "preferred"]),
    issuance_type: z.literal("FOUNDERS_STOCK").optional(),
  }),
  z.strictObject({
    ...stock,
    kind: z.literal("rsa"),
    vesting_terms_id: id,
  }),
  z
    .strictObject({
      ...issuance,
      kind: z.literal("option"),
      stock_class_id: id,
      stock_plan_id: id.optional(),
      option_grant_type: z.enum(["ISO", "NSO", "INTL"]),
      quantity,
      exercise_price: money,
      early_exercisable: z.boolean(),
      expiration_date: date.nullable(),
      termination_exercise_windows: terminationWindows,
      vesting_terms_id: id.optional(),
      vesting_template_id: id.optional(),
      vesting_start_date: date.optional(),
    })
    .refine(({ date, expiration_date, termination_exercise_windows }) => {
      // Replay evaluates the full window before applying expiration. With no
      // expiration, issuance is the earliest possible termination date.
      const anchor = expiration_date ?? date;
      const yearsLeft = 9999 - Number(anchor.slice(0, 4));
      const remaining = {
        DAYS: (lastExerciseDay - Date.parse(anchor)) / millisecondsPerDay,
        MONTHS: yearsLeft * 12 + (12 - Number(anchor.slice(5, 7))),
        YEARS: yearsLeft,
      };
      return termination_exercise_windows.every(
        ({ period, period_type }) =>
          period <= maximumTerminationPeriods[period_type] &&
          period <= remaining[period_type],
      );
    }),
  z.strictObject({
    ...issuance,
    kind: z.literal("warrant"),
    stock_class_id: id,
    quantity,
    exercise_price: money,
    purchase_price: money,
    exercise_trigger: warrantTrigger,
    warrant_expiration_date: date.optional(),
  }),
  z.strictObject({ ...convertible, kind: z.enum(["safe", "note"]) }),
]);

const financingInput = z.strictObject({
  ...reference,
  name: text,
  issuance_ids: ids.min(1),
});

export const issuanceBatch = z
  .strictObject({
    companyId: z.guid().refine((value) => value === value.toLowerCase()),
    revision: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,18})$/u)
      .refine((value) => value.length < 19 || value <= "9223372036854775806"),
    issuances: z.array(issuanceInput).max(128),
    financings: z.array(financingInput).max(32),
  })
  .refine((input) => input.issuances.length > 0 || input.financings.length > 0);

export type IssuanceInput = z.infer<typeof issuanceInput>;
export type NativeIssuanceDraft = z.input<typeof issuanceBatch>;
