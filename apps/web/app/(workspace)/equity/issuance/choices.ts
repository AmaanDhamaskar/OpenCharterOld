import "server-only";

import { classIdentity } from "../../../../components/equity/convertible-fields/contract";
import type { readBoundEquityLedger } from "../../../../lib/equity/ledger-read";
import type { IssuanceChoices, IssuanceKind } from "./contract";

type Snapshot = Awaited<ReturnType<typeof readBoundEquityLedger>>["snapshot"];

export function issuanceChoices(snapshot: Snapshot): IssuanceChoices {
  const choices: IssuanceChoices = {
    holders: [],
    classes: [],
    plans: [],
    conditions: [],
    templates: [],
    legends: [],
    priorIssuances: [],
  };
  const financed = new Set<unknown>();
  for (const { payload } of snapshot.objects) {
    if (
      payload.object_type === "FINANCING" &&
      Array.isArray(payload.issuance_ids)
    )
      for (const id of payload.issuance_ids) financed.add(id);
  }
  const holderNames = new Map<string, string>();
  for (const { id: value, ocf_id: id, payload } of snapshot.objects) {
    if (payload.object_type !== "STAKEHOLDER") continue;
    const name = payload.name as { legal_name: string };
    holderNames.set(id, name.legal_name);
    choices.holders.push({
      id,
      value,
      label: label(name.legal_name, id),
    });
  }
  for (const { id: value, ocf_id: id, payload } of snapshot.objects) {
    const choice = { id, value, label: label(payload.name, id) };
    switch (payload.object_type) {
      case "STOCK_CLASS":
        choices.classes.push({
          ...choice,
          classType: String(payload.class_type),
        });
        break;
      case "STOCK_PLAN":
        if (Array.isArray(payload.stock_class_ids))
          choices.plans.push({
            ...choice,
            label: label(payload.plan_name, id),
            classIds: payload.stock_class_ids,
          });
        break;
      case "VESTING_TERMS":
        if (Array.isArray(payload.vesting_conditions))
          choices.conditions.push(choice);
        if (Array.isArray(payload.statements)) choices.templates.push(choice);
        break;
      case "STOCK_LEGEND_TEMPLATE":
        choices.legends.push(choice);
        break;
      case "TX_STOCK_ISSUANCE":
      case "TX_WARRANT_ISSUANCE":
      case "TX_CONVERTIBLE_ISSUANCE":
        if (financed.has(id) || payload.issuance_type === "RSA") break;
        choices.priorIssuances.push({
          ...choice,
          label: label(
            [
              payload.custom_id,
              holderNames.get(String(payload.stakeholder_id)),
              payload.date,
            ].join(" · "),
            id,
          ),
        });
        break;
    }
  }
  return choices;
}

function label(value: unknown, id: string) {
  return typeof value === "string" && value
    ? value + " · " + classIdentity(id)
    : classIdentity(id);
}

export function availableKinds(choices: IssuanceChoices): IssuanceKind[] {
  const kinds: IssuanceKind[] = [];
  if (choices.holders.length) {
    if (choices.classes.some(({ classType }) => classType === "COMMON"))
      kinds.push("common");
    if (choices.classes.some(({ classType }) => classType === "PREFERRED"))
      kinds.push("preferred");
    if (choices.classes.length) {
      kinds.push("option");
      if (choices.conditions.length) kinds.push("rsa");
      kinds.push("warrant");
    }
    kinds.push("safe", "note");
  }
  if (choices.priorIssuances.length) kinds.push("financing");
  return kinds;
}
