import "server-only";

import { z } from "zod";
import { prefix as convertiblePrefix } from "../../../../components/equity/convertible-fields/contract";
import { parseConvertibleFields } from "../../../../lib/equity/convertible-fields";
import type { NativeIssuanceDraft } from "../../../../lib/equity/issuance-builders";
import { date, money } from "../../../../lib/equity/issuance-builders/terms";
import {
  availableClasses,
  maxExemptions,
  terminationReasons,
  type Choice,
  type IssuanceChoices,
  type IssuanceKind,
} from "./contract";

const repeatable = new Set(["legend", "priorIssuance"]);
const evidenceReference = z.strictObject({
  documentId: z.guid(),
  versionId: z.guid(),
  page: z.int().nonnegative(),
});
const evidencePair = z.strictObject({
  instrument: evidenceReference.nullable(),
  consent: evidenceReference.nullable(),
});

export class IssuanceInputError extends Error {
  constructor(message = "Check the required fields and issuance terms.") {
    super(message);
    this.name = "IssuanceInputError";
  }
}

function invalid(): never {
  throw new IssuanceInputError();
}

function allowedChoice(value: string, choices: readonly Choice[]) {
  const selected = choices.find((choice) => choice.value === value);
  if (!selected)
    throw new IssuanceInputError("Choose a matching record from this ledger.");
  return selected.id;
}

function formFields(form: FormData, kind: IssuanceKind) {
  const entries = new Map<string, string[]>();
  let count = 0;
  let bytes = 0;
  for (const [name, value] of form.entries()) {
    if (++count > 1200 || name.length > 128 || typeof value !== "string")
      invalid();
    bytes += name.length + Buffer.byteLength(value, "utf8");
    if (bytes > 256 * 1024) invalid();
    if (name.startsWith("$ACTION_")) continue;
    if (
      (kind === "safe" || kind === "note") &&
      name.startsWith(convertiblePrefix)
    )
      continue;
    if (value.length > 8192) invalid();
    const previous = entries.get(name);
    if (previous) {
      if (!repeatable.has(name) || previous.length >= 128) invalid();
      previous.push(value);
    } else {
      entries.set(name, [value]);
    }
  }

  function take(name: string) {
    const value = entries.get(name)?.[0];
    entries.delete(name);
    return value === "" ? undefined : value;
  }

  return {
    take,
    required(name: string) {
      return take(name) ?? invalid();
    },
    choice(name: string, choices: readonly Choice[]) {
      const value = take(name);
      return value === undefined ? undefined : allowedChoice(value, choices);
    },
    many(name: string, choices: readonly Choice[]) {
      const values = entries.get(name) ?? [];
      entries.delete(name);
      if (new Set(values).size !== values.length) invalid();
      return values.map((value) => allowedChoice(value, choices));
    },
    done() {
      if (entries.size > 0) invalid();
    },
  };
}

type Fields = ReturnType<typeof formFields>;

function readMoney(
  fields: Fields,
  name: string,
  optional: true,
): z.infer<typeof money> | undefined;
function readMoney(fields: Fields, name: string): z.infer<typeof money>;
function readMoney(fields: Fields, name: string, optional = false) {
  const amount = fields.take(name + "Amount");
  const currency = fields.take(name + "Currency");
  if (optional && amount === undefined && currency === undefined) return;
  const parsed = money.safeParse({ amount, currency });
  if (!parsed.success)
    throw new IssuanceInputError("Enter an exact amount and currency.");
  return parsed.data;
}

function clause(fields: Fields, name: string) {
  return fields.take(name)?.replace(/\r\n/gu, "\n");
}

function readExemptions(fields: Fields) {
  const raw = fields.take("exemptionCount") ?? "0";
  if (!/^(0|[1-9][0-9]?)$/u.test(raw)) invalid();
  const count = Number(raw);
  if (count > maxExemptions) invalid();
  return Array.from({ length: count }, (_, index) => {
    const description = clause(fields, `exemption.${index}.description`);
    if (description === undefined) invalid();
    return {
      jurisdiction: fields.required(`exemption.${index}.jurisdiction`),
      description,
    };
  });
}

function exerciseWindows(fields: Fields) {
  return Object.keys(terminationReasons).flatMap((reason) => {
    const period = fields.take(reason + "Period");
    const unit = fields.take(reason + "Unit");
    if (period === undefined && unit === undefined) return [];
    if (!period || !/^(0|[1-9][0-9]{0,4})$/u.test(period)) invalid();
    const periodType = z.enum(["DAYS", "MONTHS", "YEARS"]).safeParse(unit);
    if (!periodType.success) invalid();
    return [
      {
        reason: reason as keyof typeof terminationReasons,
        period: Number(period),
        period_type: periodType.data,
      },
    ];
  });
}

function civilDate(value: string | undefined) {
  const parsed = date.safeParse(value);
  if (!parsed.success)
    throw new IssuanceInputError("Enter a valid calendar date.");
  return parsed.data;
}

type Issuance = NativeIssuanceDraft["issuances"][number];
type ProposalIds = { issuance: string; security: string; financing: string };

function issuanceInput(
  kind: Exclude<IssuanceKind, "financing">,
  form: FormData,
  fields: Fields,
  choices: IssuanceChoices,
  ids: ProposalIds,
): Issuance {
  const shared = {
    id: ids.issuance,
    security_id: ids.security,
    custom_id: fields.required("customId"),
    date: civilDate(fields.take("date")),
    stakeholder_id: fields.choice("holder", choices.holders) ?? invalid(),
    board_approval_date: fields.take("boardApproval"),
    stockholder_approval_date: fields.take("stockholderApproval"),
    consideration_text: clause(fields, "consideration"),
    security_law_exemptions: readExemptions(fields),
  };
  if (kind === "safe" || kind === "note")
    return {
      ...shared,
      ...parseConvertibleFields(
        form,
        kind,
        new Set(choices.classes.map(({ id }) => id)),
      ),
    };

  const stockClass = fields.choice(
    "stockClass",
    availableClasses(kind, choices),
  );
  if (stockClass === undefined) invalid();
  const shares = {
    ...shared,
    stock_class_id: stockClass,
    quantity: fields.required("quantity"),
  };
  if (kind === "warrant") {
    const trigger = fields.required("warrantTrigger");
    if (trigger !== "ELECTIVE_AT_WILL" && trigger !== "ELECTIVE_IN_RANGE")
      invalid();
    return {
      ...shares,
      kind,
      purchase_price: readMoney(fields, "purchase"),
      exercise_price: readMoney(fields, "exercise"),
      warrant_expiration_date: fields.take("expiration"),
      exercise_trigger:
        trigger === "ELECTIVE_IN_RANGE"
          ? {
              type: trigger,
              trigger_id: "exercise",
              start_date: civilDate(fields.take("exerciseStart")),
              end_date: civilDate(fields.take("exerciseEnd")),
            }
          : { type: trigger, trigger_id: "exercise" },
    };
  }

  const plans = choices.plans.filter(({ classIds }) =>
    classIds.includes(stockClass),
  );
  const stock_plan_id = fields.choice("plan", plans);
  if (kind === "option") {
    const grant = z
      .enum(["ISO", "NSO", "INTL"])
      .safeParse(fields.take("grantType"));
    const early = fields.required("earlyExercise");
    if (!grant.success || (early !== "yes" && early !== "no")) invalid();
    const vesting = fields.take("vesting");
    if (vesting !== undefined && vesting !== "v1" && vesting !== "v2")
      invalid();
    const expiration = fields.take("expiration");
    return {
      ...shares,
      kind,
      stock_plan_id,
      option_grant_type: grant.data,
      exercise_price: readMoney(fields, "exercise"),
      early_exercisable: early === "yes",
      expiration_date: expiration === undefined ? null : civilDate(expiration),
      termination_exercise_windows: exerciseWindows(fields),
      vesting_terms_id:
        vesting === "v1"
          ? (fields.choice("conditions", choices.conditions) ?? invalid())
          : undefined,
      vesting_template_id:
        vesting === "v2"
          ? (fields.choice("template", choices.templates) ?? invalid())
          : undefined,
      vesting_start_date:
        vesting === "v2" ? civilDate(fields.take("vestingStart")) : undefined,
    };
  }

  const vesting_terms_id = fields.choice("conditions", choices.conditions);
  const stock = {
    ...shares,
    stock_plan_id,
    share_price: readMoney(fields, "share"),
    cost_basis: readMoney(fields, "costBasis", true),
    stock_legend_ids: fields.many("legend", choices.legends),
  };
  if (kind === "rsa")
    return {
      ...stock,
      kind,
      vesting_terms_id: vesting_terms_id ?? invalid(),
    };

  const foundersStock = fields.take("foundersStock");
  if (foundersStock !== undefined && foundersStock !== "yes") invalid();
  return {
    ...stock,
    kind,
    vesting_terms_id,
    issuance_type: foundersStock === "yes" ? "FOUNDERS_STOCK" : undefined,
  };
}

export function readIssuanceInput(
  kind: IssuanceKind,
  form: FormData,
  choices: IssuanceChoices,
  ids: ProposalIds,
) {
  const fields = formFields(form, kind);
  const issuance =
    kind === "financing"
      ? null
      : issuanceInput(kind, form, fields, choices, ids);
  const evidence = issuance
    ? evidencePair.safeParse(JSON.parse(fields.required("evidence"))).data
    : undefined;
  if (issuance && evidence === undefined) invalid();
  const include = fields.take("recordFinancing");
  if (include !== undefined && include !== "yes") invalid();
  const linked = kind === "financing" || include === "yes";
  const priorIds = linked
    ? fields.many("priorIssuance", choices.priorIssuances)
    : [];
  const financing = linked
    ? {
        id: ids.financing,
        date: civilDate(fields.take("financingDate")),
        name: fields.required("financingName"),
        issuance_ids: issuance ? [issuance.id, ...priorIds] : priorIds,
      }
    : null;
  if (
    financing &&
    (!financing.issuance_ids.length || kind === "option" || kind === "rsa")
  )
    invalid();
  fields.done();
  return { issuance, financing, evidence };
}
