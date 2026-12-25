import {
  projectLedgerWireSubjectLabel,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import { readBoundEquityLedgerSnapshot } from "@opencharter/core/server/equity-ledger";
import { buildCapTable, buildOcfIndex } from "@opencharter/equity/server";
import { isDeepStrictEqual } from "node:util";
import {
  citeLedger,
  selectShares,
} from "../../../../../../packages/agent/src/skills/ledger/evidence.ts";
import type { EquityGrant } from "../../../equity-auth.ts";
import type { getVaultSessionTransport } from "../../../vault-auth.ts";

type Command = Extract<
  AgentWireRequest["command"],
  { task: "equity_cap_table" }
>;
type Result = Extract<AgentWireEvent, { type: "final" }>["result"];
type Ledger = Extract<Result, { kind: "ledger_answer" }>["ledger"];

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
      if (!ledger) {
        if (question.kind !== "holder" && question.kind !== "class")
          return true;
        const records = objects.map(({ payload }) => payload);
        const index = buildOcfIndex(records, asOf);
        checkActive();
        const type = question.kind === "holder" ? "STAKEHOLDER" : "STOCK_CLASS";
        return (
          index.ok &&
          index.value.records.some(
            ({ id, object_type }) => id === question.id && object_type === type,
          )
        );
      }

      const { evidence } = ledger;
      if (
        evidence.companyId !== companyId ||
        evidence.revision !== revision ||
        evidence.asOf !== asOf ||
        !isDeepStrictEqual(ledger.question, question)
      ) {
        return false;
      }

      const records = objects.map(({ payload }) => payload);
      const table = buildCapTable(records, asOf, "include-available-reserves");
      checkActive();
      if (!table.ok || table.value.issuerAuthorization === null) return false;
      const expected = selectShares(table.value, question);
      const label = expected?.label;
      if (
        !expected ||
        !isDeepStrictEqual(expected.value, ledger.value) ||
        (ledger.subjectLabel !== undefined &&
          (label === undefined ||
            projectLedgerWireSubjectLabel(label) !== ledger.subjectLabel))
      ) {
        return false;
      }

      const lines = citeLedger(snapshot, asOf, records, question, expected);
      checkActive();
      return isDeepStrictEqual(lines, evidence.lines);
    },
    signal,
  );
}
