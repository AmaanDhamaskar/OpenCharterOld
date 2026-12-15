import "server-only";

import {
  buildCapTable,
  buildOcfIndex,
  decodeOcfJsonBytes,
  previewEquityPosting,
  type PostingPreviewDates,
  type PostingPreviewSnapshot,
} from "@opencharter/equity/server";
import {
  validateOcfObject,
  type OcfJsonObject,
} from "@opencharter/equity/validation";
import { types } from "node:util";
import { date } from "../issuance-builders/terms";
import { lifecycleDraft, type LifecycleEvent } from "./input";

export type { NativeLifecycleDraft } from "./input";

const draftByteLimit = 256 * 1024;
const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);
const invalidInput = { ok: false, code: "invalid_input" } as const;

function parseDraft(bytes: Uint8Array) {
  if (
    !types.isUint8Array(bytes) ||
    Reflect.get(typedArrayPrototype, "byteLength", bytes) > draftByteLimit
  )
    return;
  const decoded = decodeOcfJsonBytes(bytes);
  if (!decoded.ok) return;
  const parsed = lifecycleDraft.safeParse(decoded.value);
  if (parsed.success) return parsed.data;
}

function objectsFor(event: LifecycleEvent) {
  const fields: OcfJsonObject & { object_type: string; date: string } = {
    ...event,
  };
  delete fields.results;
  delete fields.balance;
  const objects: [typeof fields, ...OcfJsonObject[]] = [fields];
  if ("results" in event) {
    fields.resulting_security_ids = event.results.map(
      ({ security_id }) => security_id,
    );
    objects.push(...event.results);
  }
  if ("balance" in event && event.balance) {
    fields.balance_security_id = event.balance.security_id;
    objects.push(event.balance);
  }
  return objects;
}

const awardRetirements = new Set([
  "TX_EQUITY_COMPENSATION_TRANSFER",
  "TX_EQUITY_COMPENSATION_CANCELLATION",
  "TX_PLAN_SECURITY_TRANSFER",
  "TX_PLAN_SECURITY_CANCELLATION",
]);

const awardRetentions = new Set([
  "TX_EQUITY_COMPENSATION_EXERCISE",
  "TX_EQUITY_COMPENSATION_RELEASE",
  "TX_PLAN_SECURITY_EXERCISE",
  "TX_PLAN_SECURITY_RELEASE",
]);

const stockMovements = new Set([
  "TX_STOCK_TRANSFER",
  "TX_STOCK_CANCELLATION",
  "TX_STOCK_REPURCHASE",
  "TX_STOCK_CONVERSION",
]);

const vestingActions = new Set(["TX_VESTING_START", "TX_VESTING_ACCELERATION"]);

const retirements = new Set([
  ...stockMovements,
  ...awardRetirements,
  "TX_STOCK_REISSUANCE",
  "TX_STOCK_CONSOLIDATION",
]);

type IndexedLedger = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];

function retirementSources({
  object_type,
  security_id,
  security_ids,
}: IndexedLedger["transactions"][number]): readonly string[] {
  if (!retirements.has(object_type)) return [];
  if (typeof security_id === "string") return [security_id];
  return Array.isArray(security_ids)
    ? security_ids.filter((id) => typeof id === "string")
    : [];
}

function validateApprovedVestingRetirements(
  prior: readonly Readonly<OcfJsonObject>[],
  ledger: IndexedLedger,
  events: readonly LifecycleEvent[],
  proposedIds: ReadonlySet<string>,
) {
  const vestingEvents = events.filter(
    (event) =>
      event.object_type === "TX_VESTING_START" ||
      event.object_type === "TX_VESTING_ACCELERATION",
  );
  if (vestingEvents.length === 0) return;

  // A civil date does not establish whether vesting happened before retirement.
  const dates = new Set(vestingEvents.map(({ date }) => date));
  const retired = new Set<string>();
  const settled = new Set<string>();
  for (const row of ledger.transactions) {
    if (proposedIds.has(row.id) || !dates.has(row.date)) continue;
    for (const source of retirementSources(row))
      retired.add(JSON.stringify([source, row.date]));
    if (awardRetentions.has(row.object_type))
      settled.add(JSON.stringify([row.security_id, row.date]));
  }

  for (const { id, security_id, date } of vestingEvents) {
    const key = JSON.stringify([security_id, date]);
    if (retired.has(key))
      return { ok: false, code: "unsupported_vesting", sourceId: id } as const;
    if (!settled.has(key)) continue;

    // Exercise and release only retire an award if replay leaves no balance.
    const checkpoint = buildCapTable(prior, date, "include-available-reserves");
    if (!checkpoint.ok)
      return { ok: false, code: "replay_failed", failure: checkpoint } as const;
    if (!checkpoint.value.vesting.ok)
      return {
        ok: false,
        code: "replay_failed",
        failure: checkpoint.value.vesting,
      } as const;
    if (
      checkpoint.value.vesting.value.awards.settlements.some(
        ({ movement }) =>
          movement.transaction.date === date &&
          movement.source.issuance.security_id === security_id &&
          movement.balance === undefined,
      )
    )
      return { ok: false, code: "unsupported_vesting", sourceId: id } as const;
  }
}

function hasAmbiguousAwardOrder(
  ledger: IndexedLedger,
  proposedIds: ReadonlySet<string>,
) {
  // Award replay can reorder an exercise or release ahead of retirement.
  const retained = new Map<string, boolean>();
  const retired = new Map<string, boolean>();
  for (const { id, object_type, security_id, date } of ledger.transactions) {
    const proposed = proposedIds.has(id);
    const key = JSON.stringify([security_id, date]);
    if (awardRetentions.has(object_type)) {
      if (retired.has(key) && (proposed || retired.get(key))) return true;
      retained.set(key, proposed || retained.get(key) === true);
    } else if (awardRetirements.has(object_type)) {
      if (retained.has(key) && (proposed || retained.get(key))) return true;
      retired.set(key, proposed || retired.get(key) === true);
    }
  }
  return false;
}

function conversionOutsideTrigger(
  ledger: IndexedLedger,
  events: readonly LifecycleEvent[],
) {
  for (const event of events) {
    if (event.object_type !== "TX_CONVERTIBLE_CONVERSION") continue;

    // The reference index has verified the trigger and its OCF schema.
    const source = ledger.securityById(event.security_id)!.issuance;
    const triggers = source.conversion_triggers as readonly OcfJsonObject[];
    const trigger = triggers.find(
      ({ trigger_id }) => trigger_id === event.trigger_id,
    )!;
    const { type, start_date, end_date, trigger_date } = trigger;
    if (
      (type === "ELECTIVE_IN_RANGE" &&
        (event.date < (start_date as string) ||
          event.date > (end_date as string))) ||
      (type === "AUTOMATIC_ON_DATE" && event.date !== trigger_date)
    )
      return event.id;
  }
}

function validateStockVesting(
  prior: readonly Readonly<OcfJsonObject>[],
  batches: readonly ReturnType<typeof objectsFor>[],
  ledger: IndexedLedger,
) {
  const prefix = [...prior];
  for (const [transaction, ...successors] of batches) {
    prefix.push(transaction, ...successors);

    const affectedIds = new Set(
      successors
        .filter(({ object_type }) => object_type === "TX_STOCK_ISSUANCE")
        .map(({ security_id }) => security_id),
    );
    if (
      vestingActions.has(transaction.object_type) &&
      typeof transaction.security_id === "string" &&
      ledger.securityById(transaction.security_id)?.kind === "stock"
    )
      affectedIds.add(transaction.security_id);
    if (affectedIds.size === 0) continue;

    // Check newly issued or changed stock before a later event can retire it.
    const checkpoint = buildCapTable(
      prefix,
      transaction.date,
      "include-available-reserves",
    );
    if (!checkpoint.ok)
      return { ok: false, code: "replay_failed", failure: checkpoint } as const;
    if (!checkpoint.value.vesting.ok)
      return {
        ok: false,
        code: "replay_failed",
        failure: checkpoint.value.vesting,
      } as const;

    const unresolved = checkpoint.value.vesting.value.current.find(
      ({ position, vesting }) =>
        affectedIds.has(position.securityId) && vesting.kind === "unresolved",
    );
    if (unresolved?.vesting.kind === "unresolved")
      return {
        ok: false,
        code: "unsupported_vesting",
        sourceId: unresolved.vesting.sourceId,
      } as const;
  }
}

function validateVestingSources(
  ledger: IndexedLedger,
  proposedIds: ReadonlySet<string>,
): string | undefined {
  const retired = new Set<string>();
  const starts = new Map<string, string>();
  for (const row of ledger.transactions) {
    const { id, object_type, security_id, vesting_condition_id } = row;
    for (const source of retirementSources(row)) retired.add(source);
    if (!vestingActions.has(object_type)) continue;
    if (typeof security_id !== "string") continue;
    if (proposedIds.has(id)) {
      const kind = ledger.securityById(security_id)?.kind;
      if (
        (kind !== "stock" && kind !== "compensation") ||
        retired.has(security_id)
      )
        return id;
    }
    if (object_type === "TX_VESTING_START") {
      const key = JSON.stringify([security_id, vesting_condition_id]);
      const previous = starts.get(key);
      if (previous && proposedIds.has(id)) return id;
      if (previous && proposedIds.has(previous)) return previous;
      starts.set(key, id);
    }
  }
}

function conflictingPlanAdjustment(
  objects: readonly Readonly<OcfJsonObject>[],
  proposedIds: ReadonlySet<string>,
) {
  const adjustments = new Map<string, string>();
  for (const { id, object_type, stock_plan_id, date } of objects) {
    if (
      object_type !== "TX_STOCK_PLAN_POOL_ADJUSTMENT" ||
      typeof id !== "string"
    )
      continue;
    const key = JSON.stringify([stock_plan_id, date]);
    const prior = adjustments.get(key);
    if (prior && proposedIds.has(id)) return id;
    if (prior && proposedIds.has(prior)) return prior;
    adjustments.set(key, id);
  }
}

/** Build and replay a T77 native source from an authorized, evidence-complete T73 snapshot. */
export function prepareNativeLifecycle(
  ledger: PostingPreviewSnapshot,
  dates: PostingPreviewDates,
  draftBytes: Uint8Array,
) {
  const draft = parseDraft(draftBytes);
  if (!draft || !date.safeParse(dates.as_of).success) return invalidInput;
  if (
    draft.companyId !== ledger.companyId ||
    draft.revision !== ledger.revision
  )
    return { ok: false, code: "changed" } as const;

  const batches = draft.events.map(objectsFor);
  const objects = batches.flat();
  if (
    objects.some(
      (record) =>
        typeof record.date !== "string" ||
        record.date > dates.as_of ||
        !validateOcfObject(record).ok,
    )
  )
    return invalidInput;

  const replay = previewEquityPosting(
    ledger,
    {
      stage: "prepare",
      draft: {
        companyId: draft.companyId,
        expectedRevision: draft.revision,
        intent: "post_native",
        source: "native",
        objects,
        evidence: draft.evidence,
        importContext: null,
      },
    },
    dates,
  );
  if (!replay.ok)
    return { ok: false, code: "replay_failed", failure: replay } as const;

  const preview = replay.value;
  const eventIds = draft.events.map(({ id }) => id);
  const proposedIds = new Set(eventIds);
  const planConflict = conflictingPlanAdjustment(preview.objects, proposedIds);
  if (planConflict)
    return {
      ok: false,
      code: "duplicate_plan_adjustment",
      sourceId: planConflict,
    } as const;

  const ordered = preview.transactionIds.filter((id) => proposedIds.has(id));
  if (eventIds.some((id, index) => id !== ordered[index]))
    return { ok: false, code: "event_order" } as const;

  const indexed = buildOcfIndex(preview.objects, preview.asOf);
  if (!indexed.ok)
    return { ok: false, code: "replay_failed", failure: indexed } as const;
  if (hasAmbiguousAwardOrder(indexed.value, proposedIds))
    return { ok: false, code: "event_order" } as const;

  const invalidConversion = conversionOutsideTrigger(
    indexed.value,
    draft.events,
  );
  if (invalidConversion)
    return {
      ok: false,
      code: "conversion_trigger_date_mismatch",
      sourceId: invalidConversion,
    } as const;

  const eventId = validateVestingSources(indexed.value, proposedIds);
  if (eventId)
    return {
      ok: false,
      code: "unsupported_vesting",
      sourceId: eventId,
    } as const;

  const prior = preview.objects.slice(0, ledger.objects.length);
  const approvedRetirementFailure = validateApprovedVestingRetirements(
    prior,
    indexed.value,
    draft.events,
    proposedIds,
  );
  if (approvedRetirementFailure) return approvedRetirementFailure;

  const vestingFailure = validateStockVesting(prior, batches, indexed.value);
  if (vestingFailure) return vestingFailure;

  for (const { after } of preview.effects.securities) {
    if (after?.kind === "stock" && after.vesting?.kind === "unresolved")
      return {
        ok: false,
        code: "unsupported_vesting",
        sourceId: after.vesting.sourceId,
      } as const;
  }

  return {
    ok: true,
    bytes: new TextEncoder().encode(JSON.stringify(objects)),
    evidence: draft.evidence,
    preview,
  } as const;
}
