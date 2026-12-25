import type { AgentWireRequest } from "@opencharter/core";
import type { readBoundEquityLedgerSnapshot } from "@opencharter/core/server/equity-ledger";
import {
  buildCapTable,
  buildOcfIndex,
  type CapTable,
} from "@opencharter/equity/server";
import { isDeepStrictEqual } from "node:util";

type LedgerQuestion = Extract<
  AgentWireRequest["command"],
  { task: "equity_cap_table" }
>["question"];
type LedgerSnapshot = Parameters<
  Parameters<typeof readBoundEquityLedgerSnapshot>[2]
>[0]["snapshot"];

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

function selectShares(
  table: CapTable,
  question: LedgerQuestion,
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
  question: LedgerQuestion,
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
    isDeepStrictEqual(selected.value, answer.value) &&
    isDeepStrictEqual(selected.sources, answer.sources)
  );
}

// Mirror T23's evidence rules on the Core reader's verified, ordered snapshot.
export function deriveLedgerHistoryAnswer(
  snapshot: LedgerSnapshot,
  asOf: string,
  question: LedgerQuestion,
  checkActive: () => void,
) {
  const { objects } = snapshot;
  const records = objects.map(({ payload }) => payload);
  const table = buildCapTable(records, asOf, "include-available-reserves");
  checkActive();
  if (!table.ok || table.value.issuerAuthorization === null) return undefined;
  const answer = selectShares(table.value, question);
  if (!answer) return undefined;

  const index = buildOcfIndex(records, asOf);
  checkActive();
  if (!index.ok || !index.value.issuer) return undefined;
  const issuerId = index.value.issuer.id;
  const visible = new Set<string>(index.value.records.map(({ id }) => id));
  if (
    visible.size > maxLines ||
    [...answer.sources].some((id) => !visible.has(id))
  ) {
    return undefined;
  }

  const dated = objects.filter(({ ocf_id }) => visible.has(ocf_id));
  // Equity validates references before applying the cutoff.
  const rows =
    dated.length === objects.length ||
    replaysAnswer(dated, asOf, question, answer)
      ? dated
      : objects;
  checkActive();
  if (
    rows.length > maxLines ||
    rows.some(
      ({ id, ocf_id }) =>
        id.length > maxIdLength || ocf_id.length > maxIdLength,
    )
  ) {
    return undefined;
  }

  return {
    value: answer.value,
    label: answer.label,
    lines: rows.map((row) => ({
      rowId: row.id,
      ocfId: row.ocf_id,
      objectType: row.object_type,
      postedRevision: row.ledger_revision,
      position: row.position,
      kind:
        answer.sources.has(row.ocf_id) || row.ocf_id === issuerId
          ? ("answer" as const)
          : ("replay" as const),
    })),
  };
}
