import "server-only";

import { randomUUID } from "node:crypto";
import {
  agentRunRequestSchema,
  deriveAgentRunGrant,
  encodeAgentRequest,
  matchesAgentBinding,
  membershipRoleSchema,
  parseAgentRequest,
  workspaceScopesSchema,
  workspaceScopeSchema,
  type AgentAuthority,
  type AgentRunRequest,
  type AgentWireRequest,
  type WorkspaceScope,
} from "@opencharter/core";
import { z } from "zod";
import { supabaseConfig } from "../../auth/config.ts";
import { getEquityWorkerSession } from "../../auth/session.ts";
import {
  AgentRunError,
  LostAgentRunReply,
  createAgentSupabaseTransport,
  requestAgentRunJson,
  type RunActivity,
} from "./transport.ts";

export { AgentRunError } from "./transport.ts";
export {
  bounded as withAgentRunDeadline,
  openSession as openAgentRunSession,
  readGrant as readAgentRunGrant,
  validateRequest as validateAgentRunRequest,
};

type AcceptedSelection = Readonly<{
  workspace: WorkspaceScope;
  command: AgentWireRequest["command"];
  session: Session;
  run: InteractiveRun;
}>;
type InteractiveRun = Extract<AgentRunRequest, { kind: "interactive" }>;
type Session = Awaited<ReturnType<typeof openSession>>;

const timeoutMs = 10_000;
const id = z.guid().refine((value) => value === value.toLowerCase());
const timestamp = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .refine((value) => !value.startsWith("0000-"))
  .transform((value) => {
    const [seconds, fraction = ""] = value
      .replace(/(?:Z|\+00:00)$/u, "")
      .split(".");
    return seconds + "." + fraction.padEnd(6, "0") + "Z";
  });

const membershipRows = z
  .array(
    z.strictObject({
      company_id: id,
      user_id: id,
      id,
      updated_at: timestamp,
      role: membershipRoleSchema,
      workspace_scopes: workspaceScopesSchema,
    }),
  )
  .max(1);

const receiptRows = z.tuple([
  z.strictObject({
    run_id: id,
    workspace_scope: workspaceScopeSchema,
    task: z.string(),
    status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
    created_at: timestamp,
  }),
]);
type Receipt = z.output<typeof receiptRows>[0];

async function bounded<T>(
  cancellation: AbortSignal,
  operation: (activity: RunActivity) => Promise<T>,
): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([cancellation, timeout]);
  let stop: (() => void) | undefined;
  const check = () => {
    if (cancellation.aborted) throw new AgentRunError("cancelled");
    if (timeout.aborted || performance.now() >= deadline)
      throw new AgentRunError("timeout");
  };
  try {
    check();
    const interrupted = new Promise<never>((_, reject) => {
      stop = () => reject(new AgentRunError("cancelled"));
      signal.addEventListener("abort", stop, { once: true });
    });
    const result = await Promise.race([
      interrupted,
      operation({ signal, check }),
    ]);
    check();
    return result;
  } catch (error) {
    check();
    if (error instanceof AgentRunError) throw error;
    throw new AgentRunError("unavailable");
  } finally {
    if (stop) signal.removeEventListener("abort", stop);
  }
}

async function openSession({ signal, check }: RunActivity) {
  const config = supabaseConfig();
  if (!config) throw new AgentRunError("unavailable");
  check();
  const transport = createAgentSupabaseTransport(config.url);
  const checkBeforeFetch = () => {
    check();
    transport.checkBeforeFetch();
  };
  const session = await getEquityWorkerSession(
    signal,
    checkBeforeFetch,
    transport.requestFetch,
  );
  checkBeforeFetch();
  if (session.status !== "authorized") throw new AgentRunError(session.status);
  if (session.expiry <= Date.now()) throw new AgentRunError("unauthenticated");
  return {
    ...config,
    bearer: session.bearer,
    expiry: session.expiry,
    companyId: session.companyId,
    userId: session.verified.user.id,
  };
}

function requireLiveSession(session: Session, activity: RunActivity) {
  activity.check();
  if (session.expiry <= Date.now()) throw new AgentRunError("unauthenticated");
}

function requireSameSession(current: Session, original: Session) {
  if (
    current.companyId !== original.companyId ||
    current.userId !== original.userId
  ) {
    throw new AgentRunError("forbidden");
  }
  if (
    current.bearer !== original.bearer ||
    current.expiry !== original.expiry ||
    current.url !== original.url ||
    current.key !== original.key
  ) {
    throw new AgentRunError("unauthenticated");
  }
}

export async function readAgentRunAuthority(
  session: Session,
  activity: RunActivity,
): Promise<AgentAuthority> {
  const { companyId, userId } = session;
  const query = new URLSearchParams({
    select: "id,company_id,user_id,updated_at,role,workspace_scopes",
    company_id: "eq." + companyId,
    user_id: "eq." + userId,
    limit: "2",
  });
  const rows = membershipRows.safeParse(
    await requestAgentRunJson(
      session,
      "/rest/v1/memberships?" + query,
      activity,
    ),
  );
  requireLiveSession(session, activity);
  if (!rows.success) throw new AgentRunError("unavailable");

  const [member] = rows.data;
  if (!member || member.company_id !== companyId || member.user_id !== userId)
    throw new AgentRunError("forbidden");

  return {
    companyId,
    userId,
    access: "membership",
    membership: {
      companyId,
      userId,
      id: member.id,
      updatedAt: member.updated_at,
      role: member.role,
      workspace_scopes: member.workspace_scopes,
    },
  };
}

async function readGrant(
  session: Session,
  workspace: WorkspaceScope,
  task: AgentWireRequest["command"]["task"],
  activity: RunActivity,
): Promise<InteractiveRun> {
  const authority = await readAgentRunAuthority(session, activity);
  const { companyId, userId, membership } = authority;
  const run = agentRunRequestSchema.safeParse({
    companyId,
    userId,
    membershipId: membership.id,
    membershipUpdatedAt: membership.updatedAt,
    kind: "interactive",
    workspace,
    task,
  });
  if (
    !run.success ||
    run.data.kind !== "interactive" ||
    !deriveAgentRunGrant(authority, run.data)
  ) {
    throw new AgentRunError("forbidden");
  }
  return run.data;
}

function rpcScope(run: InteractiveRun) {
  return {
    p_company_id: run.companyId,
    p_actor_id: run.userId,
    p_membership_id: run.membershipId,
    p_membership_updated_at: run.membershipUpdatedAt,
    p_workspace_scope: run.workspace,
    p_task: run.task,
  };
}

function validateReceipt(value: unknown, run: InteractiveRun) {
  const parsed = receiptRows.safeParse(value);
  if (!parsed.success) throw new AgentRunError("unavailable");
  const [receipt] = parsed.data;
  if (receipt.workspace_scope !== run.workspace || receipt.task !== run.task)
    throw new AgentRunError("unavailable");
  return receipt;
}

async function readRun(
  session: Session,
  run: InteractiveRun,
  runId: string,
  activity: RunActivity,
  expectedCreatedAt?: string,
) {
  requireLiveSession(session, activity);
  const response = await requestAgentRunJson(
    session,
    "/rest/v1/rpc/read_agent_run",
    activity,
    JSON.stringify({ ...rpcScope(run), p_run_id: runId }),
  );
  requireLiveSession(session, activity);
  const receipt = validateReceipt(response, run);
  if (
    receipt.run_id !== runId ||
    (expectedCreatedAt !== undefined &&
      receipt.created_at !== expectedCreatedAt)
  ) {
    throw new AgentRunError("unavailable");
  }
  return receipt;
}

/** Confirm that an existing run can release its result under this session. */
export async function readReleasedAgentRun(
  session: Session,
  run: InteractiveRun,
  runId: string,
  activity: RunActivity,
  expectedCreatedAt?: string,
) {
  const { status, created_at } = await readRun(
    session,
    run,
    runId,
    activity,
    expectedCreatedAt,
  );
  // A closure proposal can wait at the durable human checkpoint.
  if (
    status !== "succeeded" &&
    !(run.task === "compliance_close" && status === "running")
  ) {
    throw new AgentRunError("forbidden");
  }
  return created_at;
}

function confirmIdentity(receipt: Receipt, original: Receipt) {
  if (
    receipt.run_id !== original.run_id ||
    receipt.created_at !== original.created_at
  ) {
    throw new AgentRunError("unavailable");
  }
}

function requireActive(receipt: Receipt) {
  if (receipt.status !== "queued" && receipt.status !== "running")
    throw new AgentRunError("forbidden");
}

function validateRequest(request: AgentWireRequest) {
  try {
    const encoded = encodeAgentRequest(request);
    const parsed = encoded && parseAgentRequest(encoded);
    if (parsed) return parsed;
  } catch {
    // The command and validator diagnostics may contain private text.
  }
  throw new AgentRunError("invalid_request");
}

function freezeRequest(value: object) {
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === "object") freezeRequest(child);
  }
  Object.freeze(value);
}

/** Register a command under the exact authority used to verify its selection. */
export function registerInteractiveAgentRun(
  selection: AcceptedSelection,
  cancellation: AbortSignal,
) {
  return bounded(cancellation, async (activity) => {
    // Snapshot the accepted selection before waiting for Auth or the database.
    const {
      workspace,
      command,
      session: originalSession,
      run: originalRun,
    } = structuredClone(selection);
    if (
      !workspaceScopeSchema.safeParse(workspace).success ||
      !command ||
      !originalSession ||
      !originalRun
    ) {
      throw new AgentRunError("invalid_request");
    }

    const session = await openSession(activity);
    requireSameSession(session, originalSession);
    const run = await readGrant(session, workspace, command.task, activity);
    const requestId = randomUUID();
    // Exercise T39's command validation before creating a durable row. Only the
    // confirmed database ID is used in the request returned to the broker.
    const draft = validateRequest({
      version: 1,
      binding: { requestId, runId: requestId, run },
      command,
    });
    const { binding } = draft;
    if (!matchesAgentBinding(binding, { ...binding, run: originalRun }))
      throw new AgentRunError("forbidden");

    const scope = rpcScope(run);
    const createBody = JSON.stringify({ ...scope, p_request_id: requestId });

    async function confirmLiveGrant(currentActivity: RunActivity) {
      const current = await openSession(currentActivity);
      requireSameSession(current, session);
      const currentRun = await readGrant(
        session,
        run.workspace,
        run.task,
        currentActivity,
      );
      if (!matchesAgentBinding(binding, { ...binding, run: currentRun }))
        throw new AgentRunError("forbidden");
    }

    async function createRun() {
      requireLiveSession(session, activity);
      const response = await requestAgentRunJson(
        session,
        "/rest/v1/rpc/create_agent_run",
        activity,
        createBody,
      );
      requireLiveSession(session, activity);
      const receipt = validateReceipt(response, run);
      requireActive(receipt);
      return receipt;
    }

    let issued: Receipt;
    try {
      issued = await createRun();
    } catch (error) {
      if (!(error instanceof LostAgentRunReply)) throw error;
      await confirmLiveGrant(activity);
      issued = await createRun();
    }

    await confirmLiveGrant(activity);
    const durable = await readRun(
      session,
      run,
      issued.run_id,
      activity,
      issued.created_at,
    );
    requireActive(durable);
    // Lookup proves durability. Exact replay also checks the request ID
    // mapping, which is absent from the T07 lookup receipt.
    const replayed = await createRun();
    confirmIdentity(replayed, issued);
    if (
      (issued.status === "running" && durable.status === "queued") ||
      (durable.status === "running" && replayed.status === "queued")
    ) {
      throw new AgentRunError("unavailable");
    }

    const request = validateRequest({
      ...draft,
      binding: { ...draft.binding, runId: issued.run_id },
    });
    freezeRequest(request);
    const expected = JSON.stringify(request);

    return Object.freeze({
      request,
      expiresAt: session.expiry,
      getBearer() {
        if (cancellation.aborted) throw new AgentRunError("cancelled");
        if (session.expiry <= Date.now())
          throw new AgentRunError("unauthenticated");
        return session.bearer;
      },
      recheck(candidate: AgentWireRequest, signal?: AbortSignal) {
        const combined = signal
          ? AbortSignal.any([cancellation, signal])
          : cancellation;
        return bounded(combined, async (finalActivity) => {
          if (JSON.stringify(validateRequest(candidate)) !== expected)
            throw new AgentRunError("forbidden");

          await confirmLiveGrant(finalActivity);
          await readReleasedAgentRun(
            session,
            run,
            issued.run_id,
            finalActivity,
            issued.created_at,
          );
          return true as const;
        });
      },
    });
  });
}
