import { validateOcfObject } from "../validation.ts";
import type { OcfValidationResult } from "../validation.ts";
import { inspectOcfJson, isOcfJsonObject } from "./json-input.ts";
import {
  checkConversionCapitalization,
  checkObjectRelationships,
  effectiveDate,
} from "./object-relationships.ts";
import { compareText, orderByDependencies } from "./replay-order.ts";
import {
  addDependency,
  OcfRelationshipError,
  rejectRelationship,
  textField,
  textList,
} from "./relationship-types.ts";
import type {
  IssuedSecurity,
  OcfIssuance,
  OcfRecord,
  OcfTransaction,
} from "./relationship-types.ts";
import { isDate } from "./schema-formats.ts";
import {
  checkSecurityRelationships,
  checkStockPlanRelationships,
  issuanceTriggers,
  stockConversionTargets,
  transactionPolicies,
} from "./security-relationships.ts";
import {
  addVestingDependencies,
  checkVestingEvent,
  checkVestingReferences,
  indexVestingReferences,
} from "./vesting-references.ts";
import type { RecordedVesting, ReplayNode } from "./vesting-references.ts";

type Failure =
  | Extract<OcfValidationResult<never>, { ok: false }>
  | { ok: false; code: OcfRelationshipError["code"]; message: string };

interface OcfSnapshot {
  readonly asOf: string;
  readonly issuer: OcfRecord | undefined;
  readonly records: readonly OcfRecord[];
  readonly transactions: readonly OcfTransaction[];
  objectById(id: string): OcfRecord | undefined;
  securityById(id: string): IssuedSecurity | undefined;
  resultParentBySecurityId(id: string): OcfTransaction | undefined;
}

function freezeJson(value: unknown) {
  if (value === null || typeof value !== "object") return;
  for (const child of Object.values(value)) freezeJson(child);
  Object.freeze(value);
}

function isTransaction(record: OcfRecord): record is OcfTransaction {
  return Object.hasOwn(transactionPolicies, record.object_type);
}

export function buildOcfIndex(
  input: unknown,
  asOf: unknown,
): { ok: true; value: OcfSnapshot } | Failure {
  try {
    if (typeof asOf !== "string" || asOf.length !== 10 || !isDate(asOf))
      rejectRelationship("invalid_cutoff");
    const unsafe = inspectOcfJson(input);
    if (unsafe) rejectRelationship(unsafe);
    if (!Array.isArray(input)) rejectRelationship("invalid_collection");

    const records: OcfRecord[] = [];
    for (const item of input) {
      const validated = validateOcfObject(item);
      if (!validated.ok) {
        if (
          validated.code === "unknown_object_type" &&
          isOcfJsonObject(item) &&
          typeof item.object_type === "string" &&
          /^(TX_|CE_)/.test(item.object_type)
        ) {
          rejectRelationship("unsupported_transaction");
        }
        return validated;
      }
      const record = structuredClone(validated.value) as OcfRecord;
      freezeJson(record);
      records.push(record);
    }
    return { ok: true, value: indexRecords(records, asOf) };
  } catch (error) {
    if (!(error instanceof OcfRelationshipError)) throw error;
    return { ok: false, code: error.code, message: error.message };
  }
}

function indexRecords(
  records: readonly OcfRecord[],
  asOf: string,
): OcfSnapshot {
  const objects = new Map<string, OcfRecord>();
  const securities = new Map<string, IssuedSecurity>();
  const issuances = new Map<string, IssuedSecurity>();
  const terms = new Map<string, ReturnType<typeof indexVestingReferences>>();
  const triggers = new Map<OcfIssuance, ReturnType<typeof issuanceTriggers>>();
  const planClasses = new Map<string, Set<string>>();
  const classTargets = new Map<string, ReadonlySet<string>>();
  const dates = new Map<OcfRecord, string>();
  const resultParents = new Map<OcfIssuance, OcfTransaction>();
  const prerequisites = new Map<ReplayNode, Set<ReplayNode>>();
  const recordedVesting = new Map<OcfIssuance, RecordedVesting>();
  const transactions: OcfTransaction[] = [];
  let issuer: OcfRecord | undefined;

  for (const record of records) {
    if (!record.id) rejectRelationship("invalid_identifier");
    if (objects.has(record.id)) rejectRelationship("duplicate_object_id");
    objects.set(record.id, record);
    const date = effectiveDate(record);
    if (date !== undefined) dates.set(record, date);

    if (record.object_type === "ISSUER") {
      if (issuer) rejectRelationship("issuer_count");
      issuer = record;
    }
    if (record.object_type === "VESTING_TERMS")
      terms.set(record.id, indexVestingReferences(record));
    if (record.object_type === "STOCK_CLASS") {
      const targets = stockConversionTargets(record);
      if (targets) classTargets.set(record.id, targets);
    }
    if (record.object_type === "STOCK_PLAN") {
      const legacyClass = textField(record, "stock_class_id");
      planClasses.set(
        record.id,
        new Set(
          legacyClass === undefined
            ? textList(record, "stock_class_ids")
            : [legacyClass],
        ),
      );
    }
    if (!isTransaction(record)) continue;

    const policy = transactionPolicies[record.object_type];
    if (!policy) rejectRelationship("unsupported_transaction");
    transactions.push(record);
    if (!policy.issuance) continue;
    const issuance = record as OcfIssuance;
    if (!issuance.security_id) rejectRelationship("invalid_identifier");
    if (securities.has(issuance.security_id))
      rejectRelationship("duplicate_security_id");
    const security = Object.freeze({ kind: policy.issuance, issuance });
    securities.set(issuance.security_id, security);
    issuances.set(issuance.id, security);
    triggers.set(issuance, issuanceTriggers(issuance));
  }
  if (!issuer) rejectRelationship("issuer_count");
  for (const id of securities.keys()) {
    if (objects.has(id)) rejectRelationship("identifier_collision");
  }

  function objectById(id: string, type?: OcfRecord["object_type"]): OcfRecord {
    const record = objects.get(id);
    if (!record) {
      if (securities.has(id)) rejectRelationship("wrong_reference_type");
      rejectRelationship("missing_reference");
    }
    if (type !== undefined && record.object_type !== type)
      rejectRelationship("wrong_reference_type");
    return record;
  }

  function securityById(id: string): IssuedSecurity {
    const security = securities.get(id);
    if (!security) {
      if (objects.has(id)) rejectRelationship("wrong_reference_type");
      rejectRelationship("missing_reference");
    }
    return security;
  }

  const lookup = {
    objectById,
    securityById,
    issuanceByObjectId: issuances.get.bind(issuances),
    depend(item: OcfTransaction, dependency: OcfTransaction) {
      if (dependency.date > item.date) rejectRelationship("invalid_date_order");
      if (dependency.date === item.date)
        addDependency(prerequisites, item, dependency);
    },
  };
  for (const record of records) {
    checkObjectRelationships(record, lookup);
    const issued = issuances.get(record.id);
    if (issued) checkVestingReferences(issued.issuance, terms);
  }

  const securityLookup = {
    ...lookup,
    stockConversionTargets: classTargets.get.bind(classTargets),
    claimResult(issuance: OcfIssuance, parent: OcfTransaction) {
      const existing = resultParents.get(issuance);
      if (existing === parent) rejectRelationship("duplicate_edge");
      if (existing) rejectRelationship("inconsistent_edge");
      resultParents.set(issuance, parent);
    },
    vestingEvent(event: OcfTransaction, issuance: OcfIssuance) {
      const match = checkVestingEvent(
        event,
        checkVestingReferences(issuance, terms),
      );
      if (!match) return;
      let recorded = recordedVesting.get(issuance);
      if (!recorded) {
        recorded = { graph: match.graph, events: new Map() };
        recordedVesting.set(issuance, recorded);
      }
      const events = recorded.events.get(match.condition);
      if (events) events.push(event);
      else recorded.events.set(match.condition, [event]);
    },
    triggerById(issuance: OcfIssuance, id: string) {
      return triggers.get(issuance)?.get(id);
    },
    resultParentByIssuance(issuance: OcfIssuance) {
      return resultParents.get(issuance);
    },
  };

  const formationDate = dates.get(issuer);
  for (const transaction of transactions) {
    if (formationDate && transaction.date < formationDate)
      rejectRelationship("invalid_date_order");
    checkSecurityRelationships(
      transaction,
      transactionPolicies[transaction.object_type]!,
      securityLookup,
    );
  }

  for (const transaction of transactions) {
    if (transaction.object_type === "TX_CONVERTIBLE_CONVERSION")
      checkConversionCapitalization(transaction, securityLookup);
  }

  transactions.sort(
    (left, right) =>
      compareText(left.date, right.date) ||
      (transactionPolicies[left.object_type]?.priority ?? 4) -
        (transactionPolicies[right.object_type]?.priority ?? 4) ||
      compareText(left.id, right.id),
  );
  // Ready barriers unblock transactions before the next transaction is chosen.
  const barriers = addVestingDependencies(
    recordedVesting.values(),
    prerequisites,
  );
  const ordered = orderByDependencies(
    [...barriers, ...transactions],
    prerequisites,
  );
  if (!ordered) rejectRelationship("cyclic_relationship");
  const replay = ordered.filter(
    (node): node is OcfTransaction => "object_type" in node,
  );
  checkStockPlanRelationships(replay, securityById, planClasses);

  function visible(record: OcfRecord | undefined): record is OcfRecord {
    if (!record) return false;
    const date = dates.get(record);
    return date === undefined || date <= asOf;
  }
  return Object.freeze({
    asOf,
    issuer: visible(issuer) ? issuer : undefined,
    records: Object.freeze(
      records
        .filter(visible)
        .sort((left, right) => compareText(left.id, right.id)),
    ),
    transactions: Object.freeze(
      replay.filter((transaction) => transaction.date <= asOf),
    ),
    objectById(id: string) {
      const record = objects.get(id);
      return visible(record) ? record : undefined;
    },
    securityById(id: string) {
      const security = securities.get(id);
      return security && visible(security.issuance) ? security : undefined;
    },
    resultParentBySecurityId(id: string) {
      const security = securities.get(id);
      if (!security || !visible(security.issuance)) return;
      return resultParents.get(security.issuance);
    },
  });
}
