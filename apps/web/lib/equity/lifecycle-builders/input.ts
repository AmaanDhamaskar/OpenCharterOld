import "server-only";

import {
  validateOcfObject,
  type OcfJsonObject,
} from "@opencharter/equity/validation";
import { z } from "zod";
import {
  date,
  id,
  money,
  positiveMoney,
  quantity,
  text,
} from "../issuance-builders/terms";

const uuid = z.guid().refine((value) => value === value.toLowerCase());
const issuanceTypes = new Set([
  "TX_STOCK_ISSUANCE",
  "TX_EQUITY_COMPENSATION_ISSUANCE",
  "TX_PLAN_SECURITY_ISSUANCE",
  "TX_CONVERTIBLE_ISSUANCE",
  "TX_WARRANT_ISSUANCE",
]);

type Successor = OcfJsonObject & {
  id: string;
  security_id: string;
  date: string;
};

const successor = z.custom<Successor>((value) => {
  const parsed = validateOcfObject(value);
  if (!parsed.ok || !issuanceTypes.has(parsed.value.object_type)) return false;
  const { id: objectId, security_id, date: issueDate } = parsed.value;
  return (
    id.safeParse(objectId).success &&
    id.safeParse(security_id).success &&
    date.safeParse(issueDate).success
  );
});

const transaction = {
  id,
  date,
  comments: z.array(text).max(16).optional(),
};
const security = { ...transaction, security_id: id };
const balance = { balance: successor.optional() };
const results = { results: z.array(successor).min(1).max(16) };
const consideration = { consideration_text: text.optional() };

const event = z.discriminatedUnion("object_type", [
  z.strictObject({
    ...security,
    ...consideration,
    ...results,
    object_type: z.enum([
      "TX_EQUITY_COMPENSATION_EXERCISE",
      "TX_PLAN_SECURITY_EXERCISE",
    ]),
    quantity,
  }),
  z.strictObject({
    ...security,
    ...consideration,
    ...results,
    object_type: z.literal("TX_WARRANT_EXERCISE"),
    trigger_id: id,
  }),
  z.strictObject({
    ...security,
    ...consideration,
    ...results,
    ...balance,
    object_type: z.enum([
      "TX_STOCK_TRANSFER",
      "TX_EQUITY_COMPENSATION_TRANSFER",
      "TX_PLAN_SECURITY_TRANSFER",
      "TX_WARRANT_TRANSFER",
    ]),
    quantity,
  }),
  z.strictObject({
    ...security,
    ...consideration,
    ...results,
    ...balance,
    object_type: z.literal("TX_CONVERTIBLE_TRANSFER"),
    amount: positiveMoney,
  }),
  z.strictObject({
    ...security,
    ...balance,
    object_type: z.enum([
      "TX_STOCK_CANCELLATION",
      "TX_EQUITY_COMPENSATION_CANCELLATION",
      "TX_PLAN_SECURITY_CANCELLATION",
      "TX_WARRANT_CANCELLATION",
    ]),
    quantity,
    reason_text: text,
  }),
  z.strictObject({
    ...security,
    ...balance,
    object_type: z.literal("TX_CONVERTIBLE_CANCELLATION"),
    amount: positiveMoney,
    reason_text: text,
  }),
  z.strictObject({
    ...security,
    ...consideration,
    ...balance,
    object_type: z.literal("TX_STOCK_REPURCHASE"),
    quantity,
    price: money,
  }),
  z.strictObject({
    ...security,
    ...results,
    ...balance,
    object_type: z.literal("TX_STOCK_CONVERSION"),
    quantity_converted: quantity,
  }),
  z.strictObject({
    ...security,
    ...results,
    object_type: z.literal("TX_CONVERTIBLE_CONVERSION"),
    trigger_id: id,
    reason_text: text,
    capitalization_definition: z
      .strictObject({
        include_stock_class_ids: z.array(id).max(128),
        include_stock_plans_ids: z.array(id).max(128),
        include_security_ids: z.array(id).max(128),
        exclude_security_ids: z.array(id).max(128),
      })
      .optional(),
  }),
  z.strictObject({
    ...security,
    object_type: z.literal("TX_VESTING_START"),
    vesting_condition_id: id,
  }),
  z.strictObject({
    ...security,
    object_type: z.literal("TX_VESTING_ACCELERATION"),
    quantity: money.shape.amount.refine((value) => /[1-9]/u.test(value)),
    reason_text: text,
  }),
  z.strictObject({
    ...transaction,
    object_type: z.literal("TX_STOCK_PLAN_POOL_ADJUSTMENT"),
    stock_plan_id: id,
    shares_reserved: z
      .string()
      .max(128)
      .regex(/^\+?[0-9]+(?:\.0{1,10})?$/u),
    board_approval_date: date.optional(),
    stockholder_approval_date: date.optional(),
  }),
]);

export const lifecycleDraft = z.strictObject({
  companyId: uuid,
  revision: z
    .string()
    .regex(/^(0|[1-9][0-9]{0,18})$/u)
    .refine((value) => value.length < 19 || value <= "9223372036854775806"),
  events: z.array(event).min(1).max(32),
  evidence: z
    .array(
      z.strictObject({
        transaction_id: id,
        kind: z.enum(["instrument", "consent"]),
        document_id: uuid,
        document_version_id: uuid,
      }),
    )
    .max(256),
});

export type NativeLifecycleDraft = z.input<typeof lifecycleDraft>;
export type LifecycleEvent = z.output<typeof event>;
