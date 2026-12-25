import {
  projectLedgerWireSubjectLabel,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import { readBoundEquityLedgerSnapshot } from "@opencharter/core/server/equity-ledger";
import {
  buildCapTable,
  buildOcfIndex,
  type CapTable,
} from "@opencharter/equity/server";
import { isDeepStrictEqual } from "node:util";
import type { EquityGrant } from "../../../equity-auth.ts";
import type { getVaultSessionTransport } from "../../../vault-auth.ts";

type Command = Extract<
  AgentWireRequest["command"],
  { task: "equity_cap_table" }
>;
type Result = Extract<AgentWireEvent, { type: "final" }>["result"];
type Ledger = Extract<Result, { kind: "ledger_answer" }>["ledger"];

function readShares(
  table: CapTable,
  question: Command["question"],
): { value: Ledger["value"]; label?: string } | undefined {
  const { outstanding, fullyDiluted, stakeholders, stockClasses } = table;
  switch (question.kind) {
    case "fully_diluted": {
      const { total } = fullyDiluted;
      if (total.kind !== "complete") return undefined;
      return {
        value: {
          unit: "common-equivalent shares",
          shares: total.equivalent,
          basisClassId: total.basisClassId,
        },
      };
    }
    case "holder": {
      const holder = stakeholders.find(({ id }) => id === question.id);
      if (!holder) return undefined;
      const entry = outstanding.byHolder.find(({ id }) => id === holder.id);
      return {
        value: { unit: "shares", shares: entry?.shares ?? "0" },
        label: holder.legalName,
      };
    }
    case "class": {
      const entry = outstanding.byClass.find(({ id }) => id === question.id);
      if (!entry) return undefined;
      return {
        value: { unit: "shares", shares: entry.shares },
        label: stockClasses.find(({ id }) => id === entry.id)?.name,
      };
    }
    case "outstanding":
      return { value: { unit: "shares", shares: outstanding.totalShares } };
  }
}

export function verifyHistoryLedger({
  command,
  ledger,
  membership,
  transport,
  expiry,
  reauthorize,
  signal,
}: {
  command: Command;
  ledger: Ledger | null | undefined;
  membership: EquityGrant;
  transport: NonNullable<ReturnType<typeof getVaultSessionTransport>>;
  expiry: number;
  reauthorize: (signal: AbortSignal) => Promise<unknown>;
  signal: AbortSignal;
}) {
  const { revision, asOf, question } = command;
  const companyId = membership.company_id;
  return readBoundEquityLedgerSnapshot(
    {
      mode: "continuation",
      selection: {
        companyId,
        userId: membership.actor_id,
        membershipId: membership.membership_id,
        membershipUpdatedAt: membership.membership_updated_at,
        role: membership.role,
        workspaceScopes: membership.workspace_scopes,
        revision,
      },
    },
    async (_identity, bounded) => {
      await reauthorize(bounded);
      return {
        url: transport.url,
        key: transport.key,
        bearer: `Bearer ${membership.accessToken}`,
        expiry,
        verifyBearer: async () => {
          await reauthorize(bounded);
        },
      };
    },
    ({ snapshot }, { checkActive }) => {
      const { objects } = snapshot;
      if (snapshot.companyId !== companyId || snapshot.revision !== revision)
        return false;
      const hasSubject =
        question.kind === "holder" || question.kind === "class";
      if (!ledger && !hasSubject) return true;
      const records = objects.map(({ payload }) => payload);
      const index = buildOcfIndex(records, asOf);
      checkActive();
      if (!index.ok) return false;
      if (hasSubject) {
        const type = question.kind === "holder" ? "STAKEHOLDER" : "STOCK_CLASS";
        if (
          !index.value.records.some(
            ({ id, object_type }) => id === question.id && object_type === type,
          )
        ) {
          return false;
        }
      }
      if (!ledger) return true;

      const { evidence } = ledger;
      if (
        evidence.companyId !== companyId ||
        evidence.revision !== revision ||
        evidence.asOf !== asOf ||
        !isDeepStrictEqual(ledger.question, question)
      ) {
        return false;
      }

      const table = buildCapTable(records, asOf, "include-available-reserves");
      checkActive();
      if (!table.ok || table.value.issuerAuthorization === null) return false;
      const expected = readShares(table.value, question);
      const label = expected?.label?.slice(0, 200);
      if (
        !expected ||
        !isDeepStrictEqual(expected.value, ledger.value) ||
        (ledger.subjectLabel !== undefined &&
          (label === undefined ||
            projectLedgerWireSubjectLabel(label) !== ledger.subjectLabel))
      ) {
        return false;
      }

      // T23 may include later rows when needed to replay the dated answer.
      const dated = new Set<string>(index.value.records.map(({ id }) => id));
      const rows = new Map(objects.map((row) => [row.id, row]));
      for (const line of evidence.lines) {
        const row = rows.get(line.rowId);
        if (
          row?.company_id !== companyId ||
          row.ocf_id !== line.ocfId ||
          row.object_type !== line.objectType ||
          row.ledger_revision !== line.postedRevision ||
          row.position !== line.position ||
          (line.kind === "answer" && !dated.has(row.ocf_id))
        ) {
          return false;
        }
        dated.delete(row.ocf_id);
        rows.delete(row.id);
      }
      const datedCount = index.value.records.length;
      return (
        dated.size === 0 &&
        (evidence.lines.length === datedCount || rows.size === 0)
      );
    },
    signal,
  );
}
