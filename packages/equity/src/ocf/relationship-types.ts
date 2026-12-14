import type { OcfObjectType } from "../validation.ts";

declare const objectId: unique symbol;
declare const securityId: unique symbol;
export type OcfObjectId = string & { readonly [objectId]: true };
export type OcfSecurityId = string & { readonly [securityId]: true };

type ReadonlyJson =
  null | boolean | number | string | readonly ReadonlyJson[] | JsonFields;

export interface JsonFields {
  readonly [key: string]: ReadonlyJson;
}

export type OcfRecord = JsonFields & {
  readonly id: OcfObjectId;
  readonly object_type: OcfObjectType;
};

export type OcfTransaction = OcfRecord & {
  readonly date: string;
  readonly object_type: Extract<OcfObjectType, `TX_${string}` | `CE_${string}`>;
};

export type OcfIssuance = OcfTransaction & {
  readonly security_id: OcfSecurityId;
  readonly stakeholder_id: string;
};

export type SecurityKind = "stock" | "compensation" | "convertible" | "warrant";

export interface IssuedSecurity {
  readonly issuance: OcfIssuance;
  readonly kind: SecurityKind;
}

const messages = {
  unsafe_input: "OCF input must contain safe JSON values.",
  input_limit: "OCF input exceeds validation limits.",
  invalid_collection: "Expected an array of OCF records.",
  invalid_cutoff: "Expected a valid OCF cutoff date.",
  invalid_identifier: "Expected a nonempty OCF identifier.",
  duplicate_object_id: "An OCF object identifier is duplicated.",
  duplicate_security_id: "An OCF security identifier is duplicated.",
  identifier_collision: "OCF security and object identifiers overlap.",
  issuer_count: "Expected exactly one OCF issuer.",
  missing_reference: "An OCF reference has no matching target.",
  wrong_reference_type: "An OCF reference points to the wrong target type.",
  unsupported_transaction: "An OCF transaction is unsupported for replay.",
  invalid_date_order: "An OCF relationship conflicts with its effective dates.",
  duplicate_edge: "An OCF relationship is duplicated.",
  inconsistent_edge: "An OCF relationship conflicts with its source or result.",
  cyclic_relationship: "An OCF dependency graph contains a cycle.",
} as const;

export class OcfRelationshipError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.code = code;
  }
}

export function rejectRelationship(code: keyof typeof messages): never {
  throw new OcfRelationshipError(code);
}

// T05 has checked every field's shape before any of these accessors are used.
export function textField(record: JsonFields, key: string): string | undefined {
  return record[key] as string | undefined;
}

export function textList(record: JsonFields, key: string): readonly string[] {
  return (record[key] as readonly string[] | undefined) ?? [];
}

export function recordField(
  record: JsonFields,
  key: string,
): JsonFields | undefined {
  return record[key] as JsonFields | undefined;
}

export function recordList(
  record: JsonFields,
  key: string,
): readonly JsonFields[] {
  return (record[key] as readonly JsonFields[] | undefined) ?? [];
}

export function addDependency<T>(
  edges: Map<T, Set<T>>,
  item: T,
  dependency: T,
) {
  const existing = edges.get(item);
  if (existing) existing.add(dependency);
  else edges.set(item, new Set([dependency]));
}
