import {
  projectLedgerWireSubjectLabel,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import { createAgentSupabaseFetch } from "@opencharter/core/server/agent-verified-fetch";
import { readBoundEquityLedgerSnapshot } from "@opencharter/core/server/equity-ledger";
import { buildOcfIndex } from "@opencharter/equity/server";
import { isDeepStrictEqual } from "node:util";
import type { EquityGrant } from "../../../equity-auth.ts";
import type { getVaultSessionTransport } from "../../../vault-auth.ts";
import { deriveLedgerHistoryAnswer } from "./ledger-evidence.ts";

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
        requestFetch: createAgentSupabaseFetch(transport.url),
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

      const expected = deriveLedgerHistoryAnswer(
        snapshot,
        asOf,
        question,
        checkActive,
      );
      return (
        expected !== undefined &&
        isDeepStrictEqual(expected.value, ledger.value) &&
        isDeepStrictEqual(expected.lines, evidence.lines) &&
        (ledger.subjectLabel === undefined ||
          (expected.label !== undefined &&
            projectLedgerWireSubjectLabel(expected.label) ===
              ledger.subjectLabel))
      );
    },
    signal,
  );
}
