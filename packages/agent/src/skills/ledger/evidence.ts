import {
  buildCapTable,
  buildOcfIndex,
  type CapTable,
} from "@opencharter/equity/server";
import type { LedgerSelection, LedgerSnapshot } from "./answer.ts";

const maxLines = 128;
const maxIdLength = 256;
const maxLabelLength = 200;

type Shares =
  | { unit: "shares"; shares: string }
  | {
      unit: "common-equivalent shares";
      shares: string;
      basisClassId: string | null;
    };

type Answer = {
  value: Shares;
  sources: ReadonlySet<string>;
  label?: string;
};

export function selectShares(
  table: CapTable,
  question: LedgerSelection["question"],
): Answer | undefined {
  if (question.kind === "fully_diluted") {
    const { total, entries } = table.fullyDiluted;
    if (total.kind !== "complete") return undefined;

    const { basisClassId } = total;
    const sources = new Set<string>();
    if (basisClassId !== null) sources.add(basisClassId);
    for (const entry of entries) {
      const { shares, sourceIds, stockClassId, reportingQuantity } = entry;
      if (shares === "0") continue;
      for (const id of sourceIds) sources.add(id);
      if (stockClassId !== null) sources.add(stockClassId);
      if (reportingQuantity?.kind === "known" && reportingQuantity.mechanism) {
        sources.add(reportingQuantity.mechanism.sourceId);
      }
    }
    return {
      value: {
        unit: "common-equivalent shares",
        shares: total.equivalent,
        basisClassId,
      },
      sources,
    };
  }

  const { outstanding } = table;
  let shares = outstanding.totalShares;
  let label: string | undefined;
  const sources = new Set<string>();
  if (question.kind === "holder") {
    const holder = table.stakeholders.find(({ id }) => id === question.id);
    if (!holder) return undefined;

    // The engine lists a holder in byHolder only when a position remains.
    shares =
      outstanding.byHolder.find(({ id }) => id === holder.id)?.shares ?? "0";
    label = holder.legalName;
    sources.add(holder.id);
  } else if (question.kind === "class") {
    const group = outstanding.byClass.find(({ id }) => id === question.id);
    if (!group) return undefined;

    shares = group.shares;
    label = table.stockClasses.find(({ id }) => id === group.id)?.name;
    sources.add(group.id);
  }
  for (const entry of outstanding.entries) {
    if (question.kind === "holder" && entry.holderId !== question.id) continue;
    if (question.kind === "class" && entry.stockClassId !== question.id)
      continue;
    for (const id of entry.sourceIds) sources.add(id);
  }
  return {
    value: { unit: "shares", shares },
    sources,
    label: label?.slice(0, maxLabelLength),
  };
}

function replaysAnswer(
  rows: LedgerSnapshot["objects"],
  asOf: string,
  question: LedgerSelection["question"],
  answer: Answer,
) {
  const replay = buildCapTable(
    rows.map(({ payload }) => payload),
    asOf,
    "include-available-reserves",
  );
  const selected = replay.ok ? selectShares(replay.value, question) : undefined;
  return (
    selected !== undefined &&
    JSON.stringify(selected.value) === JSON.stringify(answer.value) &&
    selected.sources.size === answer.sources.size &&
    [...selected.sources].every((id) => answer.sources.has(id))
  );
}

export function citeLedger(
  snapshot: LedgerSnapshot,
  asOf: string,
  records: unknown,
  question: LedgerSelection["question"],
  answer: Answer,
) {
  const { sources } = answer;
  const indexed = buildOcfIndex(records, asOf);
  if (!indexed.ok || !indexed.value.issuer) return undefined;
  const visible = new Set<string>(indexed.value.records.map(({ id }) => id));
  if (visible.size > maxLines || [...sources].some((id) => !visible.has(id))) {
    return undefined;
  }

  // Always carry the dated rows, including history for retired positions.
  const datedRows = snapshot.objects.filter(({ ocf_id }) =>
    visible.has(ocf_id),
  );
  let included = visible;
  if (
    datedRows.length !== snapshot.objects.length &&
    !replaysAnswer(datedRows, asOf, question, answer)
  ) {
    // Equity checks references across the revision before applying the cutoff.
    // Use the full verified input when the dated rows alone cannot replay.
    if (snapshot.objects.length > maxLines) return undefined;
    included = new Set(snapshot.objects.map(({ payload }) => payload.id));
  }

  const lines = [];
  const rowIds = new Set<string>();
  for (const row of snapshot.objects) {
    const { id, ocf_id, object_type, ledger_revision, position, payload } = row;
    if (
      rowIds.has(id) ||
      ocf_id !== payload.id ||
      object_type !== payload.object_type ||
      !Number.isInteger(position) ||
      position < 1 ||
      !/^[1-9][0-9]{0,18}$/u.test(ledger_revision) ||
      BigInt(ledger_revision) > BigInt(snapshot.revision)
    ) {
      return undefined;
    }
    rowIds.add(id);
    if (!included.delete(ocf_id)) continue;
    if (id.length > maxIdLength || ocf_id.length > maxIdLength) {
      return undefined;
    }
    lines.push({
      rowId: id,
      ocfId: ocf_id,
      objectType: object_type,
      postedRevision: ledger_revision,
      position,
      kind:
        sources.has(ocf_id) || ocf_id === indexed.value.issuer.id
          ? ("answer" as const)
          : ("replay" as const),
    });
  }
  return included.size === 0 ? lines : undefined;
}
