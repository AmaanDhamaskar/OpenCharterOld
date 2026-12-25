import "server-only";

import { isDeepStrictEqual } from "node:util";
import {
  agentRunRequestSchema,
  type AgentRunRequest,
  type WorkspaceScope,
} from "@opencharter/core";
import { z } from "zod";
import {
  openAgentRunSession,
  readAgentRunGrant,
  withAgentRunDeadline,
} from "../../run/index.ts";
import {
  AgentRunError,
  requestAgentRunJson,
  type RunActivity,
} from "../../run/transport.ts";
import { detailInput, historyRow, pageInput } from "./contracts.ts";
import { requestHistoryPage } from "./transport.ts";

type Session = Awaited<ReturnType<typeof openAgentRunSession>>;
type Grant = Extract<AgentRunRequest, { kind: "interactive" }>;
type Scope = { companyId: string; workspace: WorkspaceScope };

function requireLive(session: Session, activity?: RunActivity) {
  activity?.check();
  if (session.expiry <= Date.now()) throw new AgentRunError("unauthenticated");
}

async function openAuthority(
  { companyId, workspace }: Scope,
  task: Grant["task"],
  activity: RunActivity,
) {
  const session = await openAgentRunSession(activity);
  if (session.companyId !== companyId) throw new AgentRunError("forbidden");
  const grant = await readAgentRunGrant(session, workspace, task, activity);
  return { session, grant };
}

async function confirmSession(session: Session, activity: RunActivity) {
  requireLive(session, activity);
  const current = await openAgentRunSession(activity);
  if (
    current.companyId !== session.companyId ||
    current.userId !== session.userId
  ) {
    throw new AgentRunError("forbidden");
  }
  if (
    current.bearer !== session.bearer ||
    current.expiry !== session.expiry ||
    current.url !== session.url ||
    current.key !== session.key
  ) {
    throw new AgentRunError("unauthenticated");
  }
  requireLive(session, activity);
}

async function confirmAuthority(
  session: Session,
  grant: Grant,
  activity: RunActivity,
) {
  requireLive(session, activity);
  const current = await readAgentRunGrant(
    session,
    grant.workspace,
    grant.task,
    activity,
  );
  if (!isDeepStrictEqual(current, grant)) throw new AgentRunError("forbidden");
  await confirmSession(session, activity);
}

function rpcScope(grant: Grant) {
  return {
    p_company_id: grant.companyId,
    p_actor_id: grant.userId,
    p_membership_id: grant.membershipId,
    p_membership_updated_at: grant.membershipUpdatedAt,
    p_workspace_scope: grant.workspace,
  };
}

function precedes(
  current: { createdAt: string; runId: string },
  previous: { createdAt: string; runId: string },
) {
  return (
    current.createdAt < previous.createdAt ||
    (current.createdAt === previous.createdAt && current.runId < previous.runId)
  );
}

/** Return the selected workspace's initiator-only T105 discovery page. */
export function listAgentHistoryRuns(
  input: unknown,
  cancellation: AbortSignal,
) {
  return withAgentRunDeadline(cancellation, async (activity) => {
    const parsed = pageInput.safeParse(input);
    if (!parsed.success) throw new AgentRunError("invalid_request");

    const { after, limit, workspace } = parsed.data;
    const { session, grant } = await openAuthority(
      parsed.data,
      "vault_read",
      activity,
    );
    requireLive(session, activity);
    const reply = await requestHistoryPage(session, activity, {
      ...rpcScope(grant),
      p_limit: limit,
      ...(after && {
        p_before_created_at: after.createdAt,
        p_before_run_id: after.runId,
      }),
    });
    requireLive(session, activity);
    const rows = historyRow.array().max(limit).safeParse(reply);
    if (!rows.success) throw new AgentRunError("unavailable");

    const seen = new Set<string>(after ? [after.runId] : []);
    let previous = after;
    for (const row of rows.data) {
      const position = { createdAt: row.created_at, runId: row.run_id };
      const run = agentRunRequestSchema.safeParse({ ...grant, task: row.task });
      if (
        row.workspace_scope !== workspace ||
        !run.success ||
        seen.has(position.runId) ||
        (previous && !precedes(position, previous))
      ) {
        throw new AgentRunError("unavailable");
      }
      seen.add(position.runId);
      previous = position;
    }

    await confirmAuthority(session, grant, activity);
    const next = rows.data.length === limit ? previous : undefined;
    return { runs: rows.data, next: next ?? null };
  });
}

async function readExactRun(
  session: Session,
  grant: Grant,
  runId: string,
  activity: RunActivity,
) {
  requireLive(session, activity);
  const reply = await requestAgentRunJson(
    session,
    "/rest/v1/rpc/read_agent_run",
    activity,
    JSON.stringify({ ...rpcScope(grant), p_task: grant.task, p_run_id: runId }),
  );
  requireLive(session, activity);
  const parsed = z.tuple([historyRow]).safeParse(reply);
  if (!parsed.success) throw new AgentRunError("unavailable");
  const [row] = parsed.data;
  if (
    row.run_id !== runId ||
    row.workspace_scope !== grant.workspace ||
    row.task !== grant.task
  ) {
    throw new AgentRunError("unavailable");
  }
  return row.created_at;
}

/** Bind a private detail request and its later recheck to the exact current viewer. */
export function authorizeAgentHistoryRun(
  input: unknown,
  cancellation: AbortSignal,
) {
  return withAgentRunDeadline(cancellation, async (activity) => {
    const parsed = detailInput.safeParse(input);
    if (!parsed.success) throw new AgentRunError("invalid_request");

    const { task, runId } = parsed.data;
    const { session, grant } = await openAuthority(parsed.data, task, activity);
    const createdAt = await readExactRun(session, grant, runId, activity);
    await confirmAuthority(session, grant, activity);

    const selection = Object.freeze({ run: Object.freeze(grant), runId });
    return Object.freeze({
      getWorkerInput() {
        if (cancellation.aborted) throw new AgentRunError("cancelled");
        requireLive(session);
        return { selection, bearer: session.bearer, expiresAt: session.expiry };
      },
      recheck(signal?: AbortSignal) {
        const combined = signal
          ? AbortSignal.any([cancellation, signal])
          : cancellation;
        return withAgentRunDeadline(combined, async (currentActivity) => {
          await confirmSession(session, currentActivity);
          const currentCreatedAt = await readExactRun(
            session,
            grant,
            runId,
            currentActivity,
          );
          if (currentCreatedAt !== createdAt)
            throw new AgentRunError("unavailable");
          await confirmAuthority(session, grant, currentActivity);
        });
      },
    });
  });
}
