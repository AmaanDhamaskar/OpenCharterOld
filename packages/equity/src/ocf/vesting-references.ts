import { orderByDependencies } from "./replay-order.ts";
import {
  addDependency,
  recordField,
  recordList,
  rejectRelationship,
  textField,
  textList,
} from "./relationship-types.ts";
import type {
  JsonFields,
  OcfIssuance,
  OcfRecord,
  OcfTransaction,
} from "./relationship-types.ts";

type VestingReferences =
  | { version: 1; conditions: ReadonlyMap<string, JsonFields> }
  | { version: 2; events: ReadonlySet<string> };

export function indexVestingReferences(terms: OcfRecord): VestingReferences {
  if (terms.statements !== undefined) {
    const events = new Set<string>();
    for (const statement of recordList(terms, "statements")) {
      const event = recordField(statement, "event_condition");
      if (event) events.add(textField(event, "event_id")!);
    }
    return { version: 2, events };
  }

  const conditions = new Map<string, JsonFields>();
  for (const condition of recordList(terms, "vesting_conditions")) {
    const id = textField(condition, "id")!;
    if (conditions.has(id)) rejectRelationship("duplicate_edge");
    conditions.set(id, condition);
  }

  const prerequisites = new Map<JsonFields, Set<JsonFields>>();
  for (const condition of conditions.values()) {
    for (const next of textList(condition, "next_condition_ids")) {
      const dependent = conditions.get(next);
      if (!dependent) rejectRelationship("missing_reference");
      addDependency(prerequisites, dependent, condition);
    }
    const relative = textField(
      recordField(condition, "trigger")!,
      "relative_to_condition_id",
    );
    if (relative !== undefined) {
      const anchor = conditions.get(relative);
      if (!anchor) rejectRelationship("missing_reference");
      addDependency(prerequisites, condition, anchor);
    }
  }

  if (!orderByDependencies([...conditions.values()], prerequisites))
    rejectRelationship("cyclic_relationship");
  return { version: 1, conditions };
}

export function checkVestingReferences(
  issuance: OcfIssuance,
  terms: ReadonlyMap<string, VestingReferences>,
): VestingReferences | undefined {
  const v1 = textField(issuance, "vesting_terms_id");
  const v2 = textField(issuance, "vesting_template_id");
  const id = v1 ?? v2;
  if (id === undefined) return;
  const references = terms.get(id);
  if (!references) rejectRelationship("missing_reference");
  if (references.version !== (v1 === undefined ? 2 : 1))
    rejectRelationship("wrong_reference_type");
  return references;
}

export function checkVestingEvent(
  event: OcfTransaction,
  references: VestingReferences | undefined,
) {
  const eventId = textField(event, "event_id");
  if (eventId !== undefined) {
    if (!references) rejectRelationship("missing_reference");
    if (references.version !== 2) rejectRelationship("wrong_reference_type");
    if (!references.events.has(eventId))
      rejectRelationship("missing_reference");
    return;
  }

  if (!references) rejectRelationship("missing_reference");
  if (references.version !== 1) rejectRelationship("wrong_reference_type");
  const condition = references.conditions.get(
    textField(event, "vesting_condition_id")!,
  );
  if (!condition) rejectRelationship("missing_reference");
  const trigger = recordField(condition, "trigger")!;
  const expected =
    event.object_type === "TX_VESTING_START"
      ? "VESTING_START_DATE"
      : "VESTING_EVENT";
  if (textField(trigger, "type") !== expected)
    rejectRelationship("wrong_reference_type");
}
