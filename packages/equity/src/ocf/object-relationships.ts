import {
  recordField,
  recordList,
  rejectRelationship,
  textField,
  textList,
} from "./relationship-types.ts";
import type {
  IssuedSecurity,
  JsonFields,
  OcfIssuance,
  OcfRecord,
  OcfTransaction,
} from "./relationship-types.ts";

export interface ObjectRelationships {
  objectById(id: string, type?: OcfRecord["object_type"]): OcfRecord;
  issuanceByObjectId(id: string): IssuedSecurity | undefined;
}

interface CapitalizationRelationships extends ObjectRelationships {
  securityById(id: string): IssuedSecurity;
  resultParentByIssuance(issuance: OcfIssuance): OcfTransaction | undefined;
  triggerById(issuance: OcfIssuance, id: string): JsonFields | undefined;
  depend(item: OcfTransaction, dependency: OcfTransaction): void;
}

function distinct(ids: readonly string[]): readonly string[] {
  if (new Set(ids).size !== ids.length) rejectRelationship("duplicate_edge");
  return ids;
}

export function effectiveDate(record: JsonFields): string | undefined {
  switch (record.object_type) {
    case "ISSUER":
      return textField(record, "formation_date");
    case "VALUATION":
      return textField(record, "effective_date");
    case "STOCK_CLASS":
    case "STOCK_PLAN":
      return textField(record, "board_approval_date");
    default:
      return textField(record, "date");
  }
}

export function checkObjectRelationships(
  record: OcfRecord,
  lookup: ObjectRelationships,
) {
  const date = effectiveDate(record);
  const isTransaction =
    record.object_type.startsWith("TX_") ||
    record.object_type.startsWith("CE_");
  const fields = {
    issuer_id: "ISSUER",
    stakeholder_id: "STAKEHOLDER",
    stock_class_id: "STOCK_CLASS",
    stock_plan_id: "STOCK_PLAN",
    vesting_terms_id: "VESTING_TERMS",
    vesting_template_id: "VESTING_TERMS",
  } as const;

  for (const [field, type] of Object.entries(fields)) {
    const id = textField(record, field);
    if (id === undefined) continue;
    const target = lookup.objectById(id, type);
    if (isTransaction) checkInTime(target, date);
  }

  for (const id of distinct(textList(record, "stock_class_ids")))
    lookup.objectById(id, "STOCK_CLASS");
  for (const id of distinct(textList(record, "stock_legend_ids")))
    lookup.objectById(id, "STOCK_LEGEND_TEMPLATE");

  for (const reference of recordList(record, "related_objects")) {
    lookup.objectById(
      textField(reference, "object_id")!,
      textField(reference, "object_type")! as OcfRecord["object_type"],
    );
  }

  for (const id of distinct(textList(record, "issuance_ids"))) {
    lookup.objectById(id);
    const security = lookup.issuanceByObjectId(id);
    if (!security) rejectRelationship("wrong_reference_type");
    if (date && security.issuance.date > date)
      rejectRelationship("invalid_date_order");
  }

  for (const right of recordList(record, "conversion_rights"))
    checkRight(right);
  for (const field of ["conversion_triggers", "exercise_triggers"]) {
    for (const trigger of recordList(record, field))
      checkRight(recordField(trigger, "conversion_right")!);
  }
  function checkRight(right: JsonFields) {
    const classId = textField(right, "converts_to_stock_class_id");
    if (classId !== undefined) lookup.objectById(classId, "STOCK_CLASS");
  }
}

export function checkConversionCapitalization(
  conversion: OcfTransaction,
  lookup: CapitalizationRelationships,
) {
  const capitalization = recordField(conversion, "capitalization_definition");
  if (!capitalization) return;

  const date = conversion.date;
  for (const id of distinct(
    textList(capitalization, "include_stock_class_ids"),
  ))
    checkInTime(lookup.objectById(id, "STOCK_CLASS"), date);
  for (const id of distinct(
    textList(capitalization, "include_stock_plans_ids"),
  ))
    checkInTime(lookup.objectById(id, "STOCK_PLAN"), date);

  const source = lookup.securityById(textField(conversion, "security_id")!);
  const trigger = lookup.triggerById(
    source.issuance,
    textField(conversion, "trigger_id")!,
  )!;
  const right = recordField(trigger, "conversion_right")!;
  const mechanism = recordField(right, "conversion_mechanism")!;
  const rules = recordField(mechanism, "capitalization_definition_rules");

  for (const id of distinct(textList(capitalization, "include_security_ids"))) {
    const { kind, issuance } = lookup.securityById(id);
    checkInTime(issuance, date);
    const parent = lookup.resultParentByIssuance(issuance);
    // Use checked result links to identify shares issued as part of the conversion.
    if (
      kind === "stock" &&
      (parent === conversion ||
        (rules?.include_other_converting_securities === true &&
          parent?.object_type === "TX_CONVERTIBLE_CONVERSION" &&
          parent.date === date))
    )
      continue;
    lookup.depend(conversion, issuance);
  }
  for (const id of distinct(textList(capitalization, "exclude_security_ids")))
    checkInTime(lookup.securityById(id).issuance, date);
}

function checkInTime(record: OcfRecord, date: string | undefined) {
  const targetDate = effectiveDate(record);
  if (date && targetDate && targetDate > date)
    rejectRelationship("invalid_date_order");
}
