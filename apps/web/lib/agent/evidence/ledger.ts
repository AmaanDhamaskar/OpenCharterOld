import "server-only";

import { projectLedgerWireSubjectLabel } from "@opencharter/core";
import {
  EquityLedgerReadError,
  readBoundEquityLedgerSnapshot,
} from "@opencharter/core/server/equity-ledger";
import {
  buildCapTable,
  buildOcfIndex,
  type CapTable,
} from "@opencharter/equity/server";
import { isDeepStrictEqual } from "node:util";
import { openEquityLedgerSession } from "../../equity/ledger-read.ts";
import { requireSafeAgentSupabaseTransport } from "../run/transport.ts";
import { utcMicros, type Command, type Ledger, type Run } from "./contracts.ts";

type Selection = Extract<Command, { task: "equity_cap_table" }>;

export async function readSelectedLedger(
  run: Run,
  command: Selection,
  bearer: string,
  signal: AbortSignal,
) {
  const { companyId, userId } = run;
  const { snapshot, selection } = await readBoundEquityLedgerSnapshot(
    { mode: "initial", companyId, userId },
    async (scope, readSignal, checkDeadline) => {
      const check = () => {
        checkDeadline();
        requireSafeAgentSupabaseTransport();
      };
      check();
      const session = await openEquityLedgerSession(scope, readSignal, check);
      check();
      if (session.bearer !== bearer)
        throw new EquityLedgerReadError("forbidden");
      return session;
    },
    ({ snapshot, selection }) => ({ snapshot, selection }),
    signal,
  );
  if (
    snapshot.companyId !== companyId ||
    snapshot.revision !== command.revision ||
    selection.revision !== command.revision ||
    selection.membershipId !== run.membershipId ||
    utcMicros(selection.membershipUpdatedAt) !== run.membershipUpdatedAt
  ) {
    throw new EquityLedgerReadError("changed");
  }

  const records = snapshot.objects.map(({ payload }) => payload);
  const { question, asOf } = command;
  if (question.kind === "holder" || question.kind === "class") {
    const type = question.kind === "holder" ? "STAKEHOLDER" : "STOCK_CLASS";
    const index = buildOcfIndex(records, asOf);
    if (
      !index.ok ||
      !index.value.records.some(
        (record) => record.id === question.id && record.object_type === type,
      )
    ) {
      throw new EquityLedgerReadError("forbidden");
    }
  }
  return { snapshot, records };
}

function answer(table: CapTable, question: Ledger["question"]) {
  const { outstanding, fullyDiluted, stakeholders, stockClasses } = table;
  const sources = new Set<string>();
  if (question.kind === "fully_diluted") {
    const { total, entries } = fullyDiluted;
    if (total.kind !== "complete") return undefined;
    if (total.basisClassId !== null) sources.add(total.basisClassId);
    for (const entry of entries) {
      if (entry.shares === "0") continue;
      for (const id of entry.sourceIds) sources.add(id);
      if (entry.stockClassId !== null) sources.add(entry.stockClassId);
      const report = entry.reportingQuantity;
      if (report?.kind === "known" && report.mechanism)
        sources.add(report.mechanism.sourceId);
    }
    return {
      value: {
        unit: "common-equivalent shares",
        shares: total.equivalent,
        basisClassId: total.basisClassId,
      },
      sources,
    };
  }

  let shares = outstanding.totalShares;
  let label: string | undefined;
  if (question.kind === "holder") {
    const holder = stakeholders.find(({ id }) => id === question.id);
    if (!holder) return undefined;
    shares =
      outstanding.byHolder.find(({ id }) => id === holder.id)?.shares ?? "0";
    label = holder.legalName;
    sources.add(holder.id);
  }
  if (question.kind === "class") {
    const group = outstanding.byClass.find(({ id }) => id === question.id);
    if (!group) return undefined;
    shares = group.shares;
    label = stockClasses.find(({ id }) => id === group.id)?.name;
    sources.add(group.id);
  }
  for (const entry of outstanding.entries) {
    if (question.kind === "holder" && entry.holderId !== question.id) continue;
    if (question.kind === "class" && entry.stockClassId !== question.id)
      continue;
    for (const id of entry.sourceIds) sources.add(id);
  }
  return { value: { unit: "shares", shares }, sources, label };
}

export async function verifyLedger(
  run: Run,
  command: Selection,
  ledger: Ledger,
  bearer: string,
  signal: AbortSignal,
) {
  const { snapshot, records } = await readSelectedLedger(
    run,
    command,
    bearer,
    signal,
  );
  const { asOf, question } = command;
  const index = buildOcfIndex(records, asOf);
  const calculation = buildCapTable(
    records,
    asOf,
    "include-available-reserves",
  );
  if (
    !index.ok ||
    !index.value.issuer ||
    !calculation.ok ||
    calculation.value.issuerAuthorization === null
  ) {
    return false;
  }

  const expected = answer(calculation.value, question);
  if (!expected || !isDeepStrictEqual(expected.value, ledger.value))
    return false;
  const label = "label" in expected && expected.label?.slice(0, 200);
  if (
    ledger.subjectLabel !== undefined &&
    (typeof label !== "string" ||
      projectLedgerWireSubjectLabel(label) !== ledger.subjectLabel)
  ) {
    return false;
  }

  const { lines } = ledger.evidence;
  const dated = new Set<string>(index.value.records.map(({ id }) => id));
  if ([...expected.sources].some((id) => !dated.has(id))) return false;
  const datedRows = snapshot.objects.filter(({ ocf_id }) => dated.has(ocf_id));
  const replay = buildCapTable(
    datedRows.map(({ payload }) => payload),
    asOf,
    "include-available-reserves",
  );
  const datedAnswer = replay.ok ? answer(replay.value, question) : undefined;
  const rows =
    isDeepStrictEqual(datedAnswer?.value, expected.value) &&
    isDeepStrictEqual(datedAnswer?.sources, expected.sources)
      ? datedRows
      : snapshot.objects;
  if (rows.length !== lines.length) return false;

  const issuer = index.value.issuer.id;
  return rows.every((row, i) => {
    const line = lines[i];
    const direct = row.ocf_id === issuer || expected.sources.has(row.ocf_id);
    return (
      row.company_id === run.companyId &&
      row.id === line.rowId &&
      row.ocf_id === line.ocfId &&
      row.object_type === line.objectType &&
      row.ledger_revision === line.postedRevision &&
      row.position === line.position &&
      line.kind === (direct ? "answer" : "replay")
    );
  });
}
