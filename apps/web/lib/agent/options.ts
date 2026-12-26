import "server-only";

import {
  deriveAgentRunGrant,
  workspaceScopeSchema,
  type AgentAuthority,
  type AgentWireRequest,
  type WorkspaceScope,
} from "@opencharter/core";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { workspacePages } from "../workspace/routes.ts";
import {
  assistantLedgerRevisionSchema,
  type AssistantOptionsResponse,
} from "./options-response.ts";
import {
  AgentRunError,
  openAgentRunSession,
  readAgentRunAuthority,
  withAgentRunDeadline,
} from "./run/index.ts";
import { requestAgentRunJson } from "./run/transport.ts";

function allowed(
  authority: AgentAuthority,
  workspace: WorkspaceScope,
  task: AgentWireRequest["command"]["task"],
) {
  const { companyId, userId, membership } = authority;
  return Boolean(
    deriveAgentRunGrant(authority, {
      kind: "interactive",
      companyId,
      userId,
      membershipId: membership.id,
      membershipUpdatedAt: membership.updatedAt,
      workspace,
      task,
    }),
  );
}

type Workspaces = AssistantOptionsResponse["workspaces"];

function choices(
  authority: AgentAuthority,
  asOf: string,
  revision: string | undefined,
): Workspaces {
  return workspaceScopeSchema.options.flatMap((workspace) => {
    const requests: Workspaces[number]["requests"] = [];
    if (allowed(authority, workspace, "vault_read")) {
      requests.push(
        {
          id: "document-answer",
          label: "Find document evidence",
          command: { task: "vault_read", output: "answer" },
        },
        {
          id: "document-summary",
          label: "Draft a record summary",
          command: { task: "vault_read", output: "record_summary" },
        },
      );
    }
    if (workspace === "equity" && revision !== undefined) {
      requests.push({
        id: "outstanding",
        label: "How many shares are outstanding?",
        command: {
          task: "equity_cap_table",
          output: "answer",
          question: { kind: "outstanding" },
          asOf,
          revision,
        },
      });
      requests.push({
        id: "fully-diluted",
        label: "What is the fully diluted share count?",
        command: {
          task: "equity_cap_table",
          output: "answer",
          question: { kind: "fully_diluted" },
          asOf,
          revision,
        },
      });
    }
    if (allowed(authority, workspace, "compliance_obligations")) {
      requests.push({
        id: "open-obligations",
        label: "Review open obligations",
        command: { task: "compliance_obligations" },
        complianceSelection: { kind: "list", status: "open" },
      });
    }
    return requests.length
      ? [
          {
            workspace,
            label: workspacePages[workspace].label,
            requests,
            ...(allowed(authority, workspace, "compliance_close") && {
              canProposeClosure: true as const,
            }),
          },
        ]
      : [];
  });
}

const ledgerRows = z
  .array(z.strictObject({ ledger_revision: assistantLedgerRevisionSchema }))
  .max(1);

export function readAssistantOptions(cancellation: AbortSignal) {
  return withAgentRunDeadline(cancellation, async (activity) => {
    const session = await openAgentRunSession(activity);
    const authority = await readAgentRunAuthority(session, activity);
    const asOf = new Date().toISOString().slice(0, 10);
    if (!allowed(authority, "equity", "equity_cap_table"))
      return choices(authority, asOf, undefined);

    const query = new URLSearchParams({
      select: "ledger_revision::text",
      company_id: "eq." + session.companyId,
      order: "ledger_revision.desc",
      limit: "1",
    });
    const rows = ledgerRows.safeParse(
      await requestAgentRunJson(
        session,
        "/rest/v1/ocf_objects?" + query,
        activity,
      ),
    );
    if (!rows.success) throw new AgentRunError("unavailable");

    const latest = await readAgentRunAuthority(session, activity);
    if (!isDeepStrictEqual(latest, authority))
      throw new AgentRunError("forbidden");
    return choices(authority, asOf, rows.data[0]?.ledger_revision ?? "0");
  });
}
