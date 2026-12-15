import "server-only";

import type { PostingPreviewSnapshot } from "@opencharter/equity/server";
import type { StockChoice } from "../../../../lib/equity/successor-fields/contract";
import type { ChangeChoices, Source } from "./contract";

type Snapshot = Pick<PostingPreviewSnapshot, "objects">;

const operations: Record<string, Source["operations"]> = {
  TX_STOCK_ISSUANCE: {
    transfer: "TX_STOCK_TRANSFER",
    cancellation: "TX_STOCK_CANCELLATION",
    repurchase: "TX_STOCK_REPURCHASE",
    conversion: "TX_STOCK_CONVERSION",
    start: "TX_VESTING_START",
    acceleration: "TX_VESTING_ACCELERATION",
  },
  TX_EQUITY_COMPENSATION_ISSUANCE: {
    exercise: "TX_EQUITY_COMPENSATION_EXERCISE",
    transfer: "TX_EQUITY_COMPENSATION_TRANSFER",
    cancellation: "TX_EQUITY_COMPENSATION_CANCELLATION",
    start: "TX_VESTING_START",
    acceleration: "TX_VESTING_ACCELERATION",
  },
  TX_PLAN_SECURITY_ISSUANCE: {
    exercise: "TX_PLAN_SECURITY_EXERCISE",
    transfer: "TX_PLAN_SECURITY_TRANSFER",
    cancellation: "TX_PLAN_SECURITY_CANCELLATION",
    start: "TX_VESTING_START",
    acceleration: "TX_VESTING_ACCELERATION",
  },
  TX_WARRANT_ISSUANCE: {
    exercise: "TX_WARRANT_EXERCISE",
    transfer: "TX_WARRANT_TRANSFER",
    cancellation: "TX_WARRANT_CANCELLATION",
  },
  TX_CONVERTIBLE_ISSUANCE: {
    transfer: "TX_CONVERTIBLE_TRANSFER",
    cancellation: "TX_CONVERTIBLE_CANCELLATION",
    conversion: "TX_CONVERTIBLE_CONVERSION",
  },
  STOCK_PLAN: { reserve: "TX_STOCK_PLAN_POOL_ADJUSTMENT" },
};

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function references(items: unknown, key: string, label: string) {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item: unknown) => {
    if (!item || typeof item !== "object" || !(key in item)) return [];
    const record = item as Record<string, unknown>;
    const id = text(record[key]);
    return id ? [{ id, label: text(record[label]) }] : [];
  });
}

export function changeChoices({ objects }: Snapshot): ChangeChoices {
  const stock: Record<keyof ChangeChoices["stock"], StockChoice[]> = {
    holders: [],
    classes: [],
    legends: [],
    plans: [],
    vestingTerms: [],
  };
  const choices: ChangeChoices = { sources: [], stock };
  const holders = new Map<string, string>();
  const terms = new Map<string, unknown>();
  for (const { ocf_id: id, payload: record } of objects) {
    const payload: Readonly<Record<string, unknown>> = record;
    const choice = { id, label: text(payload.name) };
    switch (record.object_type) {
      case "STAKEHOLDER": {
        const name = payload.name as { legal_name: string };
        holders.set(id, name.legal_name);
        stock.holders.push({ id, label: name.legal_name });
        break;
      }
      case "STOCK_CLASS":
        stock.classes.push(choice);
        break;
      case "STOCK_LEGEND_TEMPLATE":
        stock.legends.push(choice);
        break;
      case "STOCK_PLAN":
        stock.plans.push({ id, label: text(payload.plan_name) });
        break;
      case "VESTING_TERMS":
        if (Array.isArray(payload.vesting_conditions)) {
          terms.set(id, payload.vesting_conditions);
          stock.vestingTerms.push(choice);
        }
        break;
    }
  }
  for (const { ocf_id: objectId, payload: record } of objects) {
    const payload: Readonly<Record<string, unknown>> = record;
    const objectType = record.object_type;
    if (!Object.hasOwn(operations, objectType)) continue;
    const available = { ...operations[objectType] };
    const plan = objectType === "STOCK_PLAN";
    const id = plan ? objectId : text(payload.security_id);
    if (!id) continue;
    const conditions = references(
      terms.get(text(payload.vesting_terms_id)),
      "id",
      "description",
    );
    const triggers = references(
      objectType === "TX_WARRANT_ISSUANCE"
        ? payload.exercise_triggers
        : payload.conversion_triggers,
      "trigger_id",
      "nickname",
    );
    if (!conditions.length) delete available.start;
    if (objectType === "TX_WARRANT_ISSUANCE" && !triggers.length)
      delete available.exercise;
    if (objectType === "TX_CONVERTIBLE_ISSUANCE" && !triggers.length)
      delete available.conversion;
    const date = text(payload.date);
    const label = plan
      ? text(payload.plan_name)
      : [
          text(payload.custom_id),
          holders.get(text(payload.stakeholder_id)),
          date,
          objectId,
        ]
          .filter(Boolean)
          .join(" · ");
    choices.sources.push({
      id,
      label,
      objectId,
      date,
      operations: available,
      triggers,
      conditions,
    });
  }
  return choices;
}
