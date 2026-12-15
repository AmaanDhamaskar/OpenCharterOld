import "server-only";

import { ExactValue } from "@opencharter/equity";
import { buildOcfIndex, decodeOcfJsonBytes } from "@opencharter/equity/server";
import {
  validateOcfObject,
  validateVestingStatementTemplate,
} from "@opencharter/equity/validation";
import { types } from "node:util";
import type { readBoundEquityLedger } from "../ledger-read";
import {
  SETUP_BATCH_LIMIT,
  setupRecord,
  type EquitySetupRecord,
} from "./contracts";

export type { EquitySetupRecord } from "./contracts";

type BoundLedger = Awaited<ReturnType<typeof readBoundEquityLedger>>;
type LedgerPayload = BoundLedger["snapshot"]["objects"][number]["payload"];
type SetupTarget = "ISSUER" | "STOCK_CLASS" | "STOCK_PLAN" | "STAKEHOLDER";
type ConditionTerms = Extract<
  EquitySetupRecord,
  { vesting_conditions: unknown }
>;

const messages = {
  invalid_input: "The Equity setup input is invalid or unsupported.",
  invalid_selection: "The verified Equity ledger selection is inconsistent.",
  issuer_conflict: "Equity setup requires exactly one issuer.",
  identifier_conflict: "An Equity setup identifier is already in use.",
  invalid_reference:
    "An Equity setup reference is missing or has the wrong type.",
  conflicting_input: "Equity setup contains conflicting values.",
  invalid_date_order: "An Equity setup transaction predates its target.",
} as const;

export class EquitySetupError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "EquitySetupError";
  }
}

const issuanceTypes = new Set([
  "TX_STOCK_ISSUANCE",
  "TX_CONVERTIBLE_ISSUANCE",
  "TX_EQUITY_COMPENSATION_ISSUANCE",
  "TX_PLAN_SECURITY_ISSUANCE",
  "TX_WARRANT_ISSUANCE",
]);

function parseBatch(input: unknown): EquitySetupRecord[] {
  if (
    types.isProxy(input) ||
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    input.length === 0 ||
    input.length > SETUP_BATCH_LIMIT ||
    Reflect.ownKeys(input).length !== input.length + 1
  ) {
    throw new EquitySetupError("invalid_input");
  }
  const records: EquitySetupRecord[] = [];
  for (let index = 0; index < input.length; index++) {
    const item = Object.getOwnPropertyDescriptor(input, String(index));
    if (!item?.enumerable || !("value" in item)) {
      throw new EquitySetupError("invalid_input");
    }
    // Reject unsafe JavaScript values before Zod reads them.
    const ocf = validateOcfObject(item.value);
    if (!ocf.ok) throw new EquitySetupError("invalid_input");
    const result = setupRecord.safeParse(ocf.value);
    if (!result.success) throw new EquitySetupError("invalid_input");
    if (
      result.data.object_type === "VESTING_TERMS" &&
      "statements" in result.data &&
      !validateVestingStatementTemplate(ocf.value).ok
    ) {
      throw new EquitySetupError("conflicting_input");
    }
    records.push(result.data);
  }
  return records;
}

function checkConditionSchedule(terms: ConditionTerms) {
  let starts = 0;
  let installments = 0;
  for (const condition of terms.vesting_conditions) {
    const { trigger } = condition;
    if (trigger.type === "VESTING_START_DATE") starts++;
    installments +=
      trigger.type === "VESTING_SCHEDULE_RELATIVE"
        ? trigger.period.occurrences
        : 1;

    if (trigger.type === "VESTING_SCHEDULE_RELATIVE") {
      const { length, occurrences, cliff_installment } = trigger.period;
      if (
        (length === 0 && occurrences > 1) ||
        (cliff_installment ?? 0) > occurrences ||
        (trigger.period.type === "MONTHS" && length * occurrences > 119_999)
      ) {
        throw new EquitySetupError("conflicting_input");
      }
    }

    if ("portion" in condition) {
      const numerator = ExactValue.fromDecimal(condition.portion.numerator);
      const denominator = ExactValue.fromDecimal(condition.portion.denominator);
      if (numerator.compare(denominator) > 0) {
        throw new EquitySetupError("conflicting_input");
      }
    } else if (
      terms.allocation_type !== "FRACTIONAL" &&
      ExactValue.fromDecimal(condition.quantity).denominator !== 1n
    ) {
      throw new EquitySetupError("conflicting_input");
    }
  }
  if (starts !== 1 || installments > 10_000) {
    throw new EquitySetupError("conflicting_input");
  }
}

function checkConditionDependencies(terms: ConditionTerms) {
  const conditions = terms.vesting_conditions;
  const parents = new Map(conditions.map(({ id }) => [id, new Set<string>()]));
  const fixedDates = new Map<string, string>();
  // Both successor lists and relative anchors create replay dependencies.
  for (const { id, trigger, next_condition_ids } of conditions) {
    for (const next of next_condition_ids) parents.get(next)!.add(id);
    if (trigger.type === "VESTING_SCHEDULE_RELATIVE") {
      parents.get(id)!.add(trigger.relative_to_condition_id);
    } else if (trigger.type === "VESTING_SCHEDULE_ABSOLUTE") {
      fixedDates.set(id, trigger.date);
    }
  }

  const start = conditions.find(
    ({ trigger }) => trigger.type === "VESTING_START_DATE",
  )!;
  const ancestors = new Map<string, Set<string>>();
  for (const { id, trigger } of conditions) {
    const reachable = new Set<string>();
    const pending = [...parents.get(id)!];
    const date = fixedDates.get(id);
    while (pending.length) {
      const parent = pending.pop()!;
      if (reachable.has(parent)) continue;
      reachable.add(parent);
      const prerequisiteDate = fixedDates.get(parent);
      // Pinned civil dates sort chronologically as YYYY-MM-DD strings.
      if (
        date !== undefined &&
        prerequisiteDate !== undefined &&
        prerequisiteDate > date
      ) {
        throw new EquitySetupError("conflicting_input");
      }
      pending.push(...parents.get(parent)!);
    }
    ancestors.set(id, reachable);

    if (
      trigger.type === "VESTING_SCHEDULE_RELATIVE" &&
      trigger.period.type === "MONTHS" &&
      trigger.period.day_of_month ===
        "VESTING_START_DAY_OR_LAST_DAY_OF_MONTH" &&
      !reachable.has(start.id)
    ) {
      throw new EquitySetupError("conflicting_input");
    }
  }

  const zero = ExactValue.fromInteger(0n);
  const paying = conditions.filter((condition) => {
    const amount =
      "portion" in condition ? condition.portion.numerator : condition.quantity;
    return ExactValue.fromDecimal(amount).compare(zero) > 0;
  });
  for (const condition of paying) {
    if (
      "portion" in condition &&
      condition.portion.remainder &&
      paying.some(
        ({ id }) =>
          id !== condition.id &&
          !ancestors.get(condition.id)!.has(id) &&
          !ancestors.get(id)!.has(condition.id),
      )
    ) {
      throw new EquitySetupError("conflicting_input");
    }
  }
}

function adjustmentKey(record: EquitySetupRecord | LedgerPayload) {
  const { object_type: type } = record;
  switch (type) {
    case "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT":
      return JSON.stringify([type, record.issuer_id, record.date]);
    case "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT":
      return JSON.stringify([type, record.stock_class_id, record.date]);
    case "TX_STOCK_PLAN_POOL_ADJUSTMENT":
      return JSON.stringify([type, record.stock_plan_id, record.date]);
    case "CE_STAKEHOLDER_STATUS":
      return JSON.stringify([type, record.stakeholder_id, record.date]);
  }
}

function checkReferences(records: EquitySetupRecord[], ledger: BoundLedger) {
  const { snapshot, selection } = ledger;
  if (
    snapshot.companyId !== selection.companyId ||
    snapshot.revision !== selection.revision ||
    (snapshot.objects.length === 0) !== (selection.revision === "0")
  ) {
    throw new EquitySetupError("invalid_selection");
  }

  const objects = new Map<string, EquitySetupRecord | LedgerPayload>();
  const securities = new Set<string>();
  const adjustments = new Set<string>();
  let issuer: EquitySetupRecord | LedgerPayload | undefined;
  let issuerCount = 0;
  for (const row of snapshot.objects) {
    if (
      row.company_id !== selection.companyId ||
      row.ocf_id !== row.payload.id ||
      row.object_type !== row.payload.object_type ||
      objects.has(row.ocf_id)
    ) {
      throw new EquitySetupError("invalid_selection");
    }
    objects.set(row.ocf_id, row.payload);
    const key = adjustmentKey(row.payload);
    if (key !== undefined) adjustments.add(key);
    if (row.object_type === "ISSUER") {
      issuer = row.payload;
      issuerCount++;
    }
    if (
      issuanceTypes.has(row.object_type) &&
      typeof row.payload.security_id === "string"
    ) {
      securities.add(row.payload.security_id);
    }
  }
  if (snapshot.objects.length && issuerCount !== 1) {
    throw new EquitySetupError("issuer_conflict");
  }
  for (const record of records) {
    if (objects.has(record.id) || securities.has(record.id)) {
      throw new EquitySetupError("identifier_conflict");
    }
    objects.set(record.id, record);
    if (record.object_type === "ISSUER") {
      issuer = record;
      issuerCount++;
    }
  }
  if (issuerCount !== 1 || !issuer) {
    throw new EquitySetupError("issuer_conflict");
  }

  const conditionTerms = records.filter(
    (record) =>
      record.object_type === "VESTING_TERMS" && "vesting_conditions" in record,
  );
  if (conditionTerms.length) {
    conditionTerms.forEach(checkConditionSchedule);
    // T15 checks duplicate condition IDs, missing edges and cycles.
    const indexed = buildOcfIndex([issuer, ...conditionTerms], "9999-12-31");
    if (!indexed.ok) {
      throw new EquitySetupError(
        indexed.code === "missing_reference"
          ? "invalid_reference"
          : "conflicting_input",
      );
    }
    conditionTerms.forEach(checkConditionDependencies);
  }

  function requireTarget(id: string, type: SetupTarget, date?: string) {
    const target = objects.get(id);
    if (!target || target.object_type !== type) {
      throw new EquitySetupError("invalid_reference");
    }
    if (!date) return;
    const effective =
      type === "ISSUER" && "formation_date" in target
        ? target.formation_date
        : "board_approval_date" in target
          ? target.board_approval_date
          : undefined;
    if (typeof effective === "string" && effective > date) {
      throw new EquitySetupError("invalid_date_order");
    }
  }

  for (const record of records) {
    switch (record.object_type) {
      case "STAKEHOLDER":
        if (
          record.current_relationships &&
          new Set(record.current_relationships).size !==
            record.current_relationships.length
        ) {
          throw new EquitySetupError("conflicting_input");
        }
        break;
      case "STOCK_CLASS": {
        const targets = new Set<string>();
        for (const right of record.conversion_rights ?? []) {
          const target = right.converts_to_stock_class_id;
          if (
            target === record.id ||
            (!target && !right.converts_to_future_round) ||
            (target && targets.has(target))
          ) {
            throw new EquitySetupError("conflicting_input");
          }
          if (target) {
            requireTarget(target, "STOCK_CLASS");
            targets.add(target);
          }
        }
        break;
      }
      case "STOCK_PLAN":
        if (
          new Set(record.stock_class_ids).size !== record.stock_class_ids.length
        ) {
          throw new EquitySetupError("conflicting_input");
        }
        for (const id of record.stock_class_ids) {
          requireTarget(id, "STOCK_CLASS");
        }
        break;
      case "VALUATION":
        requireTarget(record.stock_class_id, "STOCK_CLASS");
        break;
      case "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT":
        requireTarget(record.issuer_id, "ISSUER", record.date);
        break;
      case "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT":
        requireTarget(record.stock_class_id, "STOCK_CLASS", record.date);
        break;
      case "TX_STOCK_PLAN_POOL_ADJUSTMENT":
        requireTarget(record.stock_plan_id, "STOCK_PLAN", record.date);
        break;
      case "CE_STAKEHOLDER_STATUS":
        requireTarget(record.stakeholder_id, "STAKEHOLDER", record.date);
        break;
      case "CE_STAKEHOLDER_RELATIONSHIP":
        if (record.relationship_started === record.relationship_ended) {
          throw new EquitySetupError("conflicting_input");
        }
        requireTarget(record.stakeholder_id, "STAKEHOLDER");
        break;
    }
    const key = adjustmentKey(record);
    if (key !== undefined) {
      if (adjustments.has(key)) throw new EquitySetupError("conflicting_input");
      adjustments.add(key);
    }
  }
}

/** Build the exact native source for confirmation against a trusted T80 read. */
export function buildEquitySetupProposal(ledger: BoundLedger, input: unknown) {
  const records = parseBatch(input);
  checkReferences(records, ledger);
  const bytes = new TextEncoder().encode(JSON.stringify(records));
  if (!decodeOcfJsonBytes(bytes).ok) {
    throw new EquitySetupError("invalid_input");
  }
  return { kind: "native", bytes } as const;
}
