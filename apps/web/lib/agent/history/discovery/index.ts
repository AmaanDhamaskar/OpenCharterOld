import "server-only";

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
type Page = Pick<z.output<typeof pageInput>, "after" | "limit">;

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

async function readPage(
  session: Session,
  grant: Grant,
  { after, limit }: Page,
  activity: RunActivity,
) {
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
      row.workspace_scope !== grant.workspace ||
      !run.success ||
      seen.has(position.runId) ||
      (previous && !precedes(position, previous))
    ) {
      throw new AgentRunError("unavailable");
    }
    seen.add(position.runId);
    previous = position;
  }

  const next = rows.data.length === limit ? previous : undefined;
  return { runs: rows.data, next: next ?? null };
}

/** Return the selected workspace's initiator-only T105 discovery page. */
export function listAgentHistoryRuns(
  input: unknown,
  cancellation: AbortSignal,
) {
  return withAgentRunDeadline(cancellation, async (activity) => {
    const parsed = pageInput.safeParse(input);
    if (!parsed.success) throw new AgentRunError("invalid_request");

    const { session, grant } = await openAuthority(
      parsed.data,
      "vault_read",
      activity,
    );
    const page = await readPage(session, grant, parsed.data, activity);
    await confirmSession(session, activity);
    // T105 checks the live bearer session and exact grant in one transaction.
    await readPage(session, grant, { limit: 1 }, activity);
    return page;
  });
}

async function readExactRun(
  session: Session,
  grant: Grant,
  runId: string,
  activity: RunActivity,
  expectedCreatedAt?: string,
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
    row.task !== grant.task ||
    (expectedCreatedAt !== undefined && row.created_at !== expectedCreatedAt)
  ) {
    throw new AgentRunError("unavailable");
  }
  return row.created_at;
}

async function confirmExactRun(
  session: Session,
  grant: Grant,
  runId: string,
  createdAt: string,
  activity: RunActivity,
) {
  await confirmSession(session, activity);
  // T07 checks the live session and exact task grant for this run.
  await readExactRun(session, grant, runId, activity, createdAt);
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
    await confirmExactRun(session, grant, runId, createdAt, activity);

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
          await readExactRun(session, grant, runId, currentActivity, createdAt);
          await confirmExactRun(
            session,
            grant,
            runId,
            createdAt,
            currentActivity,
          );
        });
      },
    });
  });
}
