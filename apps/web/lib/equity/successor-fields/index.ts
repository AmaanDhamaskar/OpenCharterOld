import "server-only";

import { validateOcfObject } from "@opencharter/equity/validation";
import { z } from "zod";
import {
  date,
  distinct,
  id,
  money,
  quantity,
  text,
} from "../issuance-builders/terms";
import {
  includeBalanceField,
  maxExemptions,
  maxLegends,
  stockChoiceKey,
  stockField,
  stockLegendField,
  type StockChoice,
  type StockSlot,
  type SuccessorFieldsContext,
} from "./contract";

const invalid = { ok: false, code: "invalid_stock_fields" } as const;
const maxFields = 2 * (11 + maxLegends + 2 * maxExemptions) + 1;
const maxFormText = 256 * 1024;
const noOuterWhitespace = (value: string) => value === value.trim();
const newId = id.refine((value) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value));
const reference = z.string().min(1);
const exemption = z.strictObject({ jurisdiction: text, description: text });
const stock = z.strictObject({
  id: newId,
  security_id: newId,
  custom_id: newId,
  quantity: quantity.refine(noOuterWhitespace),
  share_price: money.extend({
    amount: money.shape.amount.refine(noOuterWhitespace),
    currency: money.shape.currency.length(3),
  }),
  stakeholder_id: reference,
  stock_class_id: reference,
  stock_plan_id: reference.optional(),
  vesting_terms_id: reference.optional(),
  issuance_type: z.enum(["RSA", "FOUNDERS_STOCK"]).optional(),
  stock_legend_ids: z.array(reference).max(maxLegends),
  security_law_exemptions: z.array(exemption).max(maxExemptions),
});

function collectFields(form: FormData) {
  const fields = new Map<string, string>();
  let size = 0;
  for (const [key, value] of form) {
    if (
      typeof value !== "string" ||
      fields.size === maxFields ||
      fields.has(key) ||
      (size += key.length + value.length) > maxFormText
    )
      return;
    fields.set(key, value);
  }
  return fields;
}

function take(fields: Map<string, string>, name: string) {
  const value = fields.get(name);
  fields.delete(name);
  return value;
}

function choice(items: readonly StockChoice[], value: string | undefined) {
  if (!value) return undefined;
  return items.find(({ id }) => stockChoiceKey(id) === value)?.id ?? null;
}

function parseIssuance(
  fields: Map<string, string>,
  slot: StockSlot,
  { choices, eventDate }: SuccessorFieldsContext,
) {
  const read = (name: string) => take(fields, stockField(slot, name));
  const exemptions = [];
  for (let index = 0; index < maxExemptions; index++) {
    const jurisdiction = read("exemption." + index + ".jurisdiction");
    const description = read("exemption." + index + ".description");
    if (jurisdiction === undefined && description === undefined) break;
    exemptions.push({
      jurisdiction,
      description: description?.replace(/\r\n/g, "\n"),
    });
  }

  const legends = [];
  for (const { id } of choices.legends) {
    const checked = take(fields, stockLegendField(slot, id));
    if (checked === undefined) continue;
    if (checked !== "on") return;
    legends.push(id);
  }

  const parsed = stock.safeParse({
    id: read("id"),
    security_id: read("security_id"),
    custom_id: read("custom_id"),
    quantity: read("quantity"),
    share_price: { amount: read("price"), currency: read("currency") },
    stakeholder_id: choice(choices.holders, read("stakeholder_id")),
    stock_class_id: choice(choices.classes, read("stock_class_id")),
    stock_plan_id: choice(choices.plans, read("stock_plan_id")),
    vesting_terms_id: choice(choices.vestingTerms, read("vesting_terms_id")),
    issuance_type: read("issuance_type") || undefined,
    stock_legend_ids: legends,
    security_law_exemptions: exemptions,
  });
  if (!parsed.success || parsed.data.id === parsed.data.security_id) return;
  const { stock_plan_id, vesting_terms_id, issuance_type, ...required } =
    parsed.data;
  const exemptionsEntered = required.security_law_exemptions.map(
    ({ jurisdiction, description }) =>
      JSON.stringify([jurisdiction, description]),
  );
  if (!distinct(exemptionsEntered)) return;

  const issuance = {
    ...required,
    object_type: "TX_STOCK_ISSUANCE" as const,
    date: eventDate,
    ...(stock_plan_id === undefined ? {} : { stock_plan_id }),
    ...(vesting_terms_id === undefined ? {} : { vesting_terms_id }),
    ...(issuance_type === undefined ? {} : { issuance_type }),
  };
  if (validateOcfObject(issuance).ok) return issuance;
}

export function parseSuccessorFields(
  form: FormData,
  context: SuccessorFieldsContext,
) {
  if (!date.safeParse(context.eventDate).success) return invalid;
  const fields = collectFields(form);
  if (!fields) return invalid;
  const includeBalance = take(fields, includeBalanceField);
  if (
    includeBalance !== undefined &&
    (!context.allowBalance || includeBalance !== "on")
  )
    return invalid;

  const result = context.includeResult
    ? parseIssuance(fields, "result", context)
    : undefined;
  const balance = includeBalance
    ? parseIssuance(fields, "balance", context)
    : undefined;
  if (
    fields.size > 0 ||
    (context.includeResult && !result) ||
    (includeBalance && !balance) ||
    (result &&
      balance &&
      !distinct([
        result.id,
        result.security_id,
        balance.id,
        balance.security_id,
      ]))
  )
    return invalid;
  return { ok: true, result, balance } as const;
}
