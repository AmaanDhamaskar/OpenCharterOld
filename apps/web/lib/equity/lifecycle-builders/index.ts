import "server-only";

import {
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

function objectsFor(event: LifecycleEvent): OcfJsonObject[] {
  const fields: OcfJsonObject = { ...event };
  delete fields.results;
  delete fields.balance;
  const objects = [fields];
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

const retirements = new Set([
  "TX_STOCK_TRANSFER",
  "TX_STOCK_CANCELLATION",
  "TX_STOCK_REPURCHASE",
  "TX_STOCK_CONVERSION",
  "TX_STOCK_REISSUANCE",
  "TX_STOCK_CONSOLIDATION",
  "TX_EQUITY_COMPENSATION_TRANSFER",
  "TX_EQUITY_COMPENSATION_CANCELLATION",
  "TX_PLAN_SECURITY_TRANSFER",
  "TX_PLAN_SECURITY_CANCELLATION",
]);

type IndexedLedger = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];

function validateVestingSources(
  ledger: IndexedLedger,
  proposedIds: ReadonlySet<string>,
): string | undefined {
  const retired = new Set<string>();
  const starts = new Map<string, string>();
  for (const row of ledger.transactions) {
    const { id, object_type, security_id, security_ids, vesting_condition_id } =
      row;
    if (retirements.has(object_type)) {
      if (typeof security_id === "string") retired.add(security_id);
      if (Array.isArray(security_ids)) {
        for (const source of security_ids) {
          if (typeof source === "string") retired.add(source);
        }
      }
    }
    if (
      object_type !== "TX_VESTING_START" &&
      object_type !== "TX_VESTING_ACCELERATION"
    )
      continue;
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

  const objects = draft.events.flatMap(objectsFor);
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

  if (
    draft.events.some(
      ({ object_type }) =>
        object_type === "TX_VESTING_START" ||
        object_type === "TX_VESTING_ACCELERATION",
    )
  ) {
    const indexed = buildOcfIndex(preview.objects, preview.asOf);
    if (!indexed.ok)
      return { ok: false, code: "replay_failed", failure: indexed } as const;
    const eventId = validateVestingSources(indexed.value, proposedIds);
    if (eventId)
      return {
        ok: false,
        code: "unsupported_vesting",
        sourceId: eventId,
      } as const;
  }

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
