import "server-only";

import {
  openAgentRunSession,
  readAgentRunGrant,
  withAgentRunDeadline,
} from "../run/index.ts";
import type { RunActivity } from "../run/transport.ts";
import {
  dismissalInput,
  dismissalReceipt,
  finding,
  pageInput,
} from "./contracts.ts";
import { LostFindingReply, requestFindingJson } from "./transport.ts";

const unavailable = { status: "unavailable" } as const;

async function openGrant(
  companyId: string,
  workspace: "equity" | "compliance",
  { signal, check }: RunActivity,
) {
  const session = await openAgentRunSession({ signal, check });
  if (session.companyId !== companyId) throw new Error("unavailable");

  const activity = {
    signal,
    check() {
      check();
      if (session.expiry <= Date.now()) throw new Error("unavailable");
    },
  };
  const grant = await readAgentRunGrant(
    session,
    workspace,
    workspace === "equity" ? "equity_cap_table" : "compliance_obligations",
    activity,
  );

  return {
    actorId: grant.userId,
    rpc(
      name: "list_workspace_findings" | "dismiss_workspace_finding",
      inputs: Record<string, string | number>,
    ) {
      return requestFindingJson(session, activity, name, {
        ...inputs,
        p_company_id: grant.companyId,
        p_actor_id: grant.userId,
        p_membership_id: grant.membershipId,
        p_membership_updated_at: grant.membershipUpdatedAt,
        p_workspace_scope: grant.workspace,
      });
    },
  };
}

/** List eligible findings in the active company under the current scoped grant. */
export function listWorkspaceFindings(
  input: unknown,
  cancellation = new AbortController().signal,
) {
  return withAgentRunDeadline(cancellation, async (activity) => {
    const { companyId, workspace, limit, after } = pageInput.parse(input);
    if (
      after &&
      (after.companyId !== companyId || after.workspace !== workspace)
    ) {
      return unavailable;
    }

    const grant = await openGrant(companyId, workspace, activity);
    const rows = finding
      .array()
      .max(limit)
      .parse(
        await grant.rpc("list_workspace_findings", {
          p_limit: limit,
          ...(after && { p_after_finding_id: after.findingId }),
        }),
      );

    let previous = after?.findingId;
    for (const row of rows) {
      if (
        row.company_id !== companyId ||
        row.workspace_scope !== workspace ||
        (previous !== undefined && row.finding_id <= previous)
      ) {
        return unavailable;
      }
      previous = row.finding_id;
    }

    const last = rows.at(-1);
    const next =
      last && rows.length === limit
        ? { companyId, workspace, findingId: last.finding_id }
        : null;
    return { status: "ok", findings: rows, next } as const;
  }).catch(() => unavailable);
}

/** Dismiss the chosen material version and confirm its committed receipt. */
export function dismissWorkspaceFinding(
  input: unknown,
  cancellation = new AbortController().signal,
) {
  return withAgentRunDeadline(cancellation, async (activity) => {
    const { companyId, workspace, findingId, version, reason } =
      dismissalInput.parse(input);
    const grant = await openGrant(companyId, workspace, activity);

    async function dismiss() {
      const receipt = dismissalReceipt.parse(
        await grant.rpc("dismiss_workspace_finding", {
          p_finding_id: findingId,
          p_version: version,
          p_reason: reason,
        }),
      );
      if (
        receipt.company_id !== companyId ||
        receipt.workspace_scope !== workspace ||
        receipt.finding_id !== findingId ||
        receipt.version !== version ||
        receipt.dismissed_by !== grant.actorId ||
        receipt.reason !== reason
      ) {
        throw new Error("unavailable");
      }
      return receipt;
    }

    const candidate = await dismiss().catch((error: unknown) => {
      if (!(error instanceof LostFindingReply)) throw error;
      return dismiss();
    });
    // Replay the exact actor, version and reason in a separate request.
    // The database rechecks live authority and current source eligibility.
    const committed = await dismiss();
    if (candidate.dismissed_at !== committed.dismissed_at) return unavailable;
    return { status: "dismissed", receipt: committed } as const;
  }).catch(() => unavailable);
}
