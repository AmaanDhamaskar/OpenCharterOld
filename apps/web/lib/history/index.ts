import "server-only";

import {
  canViewPrivileged,
  companyRecordHistoryEventKinds,
  replayCompanyRecordHistory,
  replayVaultHistory,
  roleViewSchema,
  vaultHistoryEventKinds,
  workspaceScopeSchema,
} from "@opencharter/core";
import { z } from "zod";
import { supabaseConfig } from "../auth/config";
import { getVaultSession } from "../auth/session";
import {
  obligationHistoryEventKinds,
  replayObligationHistory,
} from "../compliance/history";
import { membershipRow, storedId, utcTimestamp } from "../compliance/schemas";
import { getWorkspace } from "../workspace/routes";

const eventLimit = 500;
const deadlineMs = 10_000;
const projection =
  "id,company_id,kind,workspace_scope,privileged,created_at,created_by,payload";
const inputSchema = z.strictObject({
  companyId: z.guid().toLowerCase(),
  workspaceScope: workspaceScopeSchema,
  cutoff: utcTimestamp,
  includePrivileged: z.boolean().default(false),
});

const historyMembershipRow = membershipRow.safeExtend({
  id: storedId,
  updated_at: utcTimestamp,
});

const eventRow = z.strictObject({
  id: storedId,
  company_id: storedId,
  kind: z.enum([
    ...companyRecordHistoryEventKinds,
    ...vaultHistoryEventKinds,
    ...obligationHistoryEventKinds,
  ]),
  workspace_scope: workspaceScopeSchema,
  privileged: z.boolean(),
  created_at: z.string(),
  created_by: storedId.nullable(),
  payload: z.unknown(),
});

const messages = {
  invalid_request: "Choose a workspace and a UTC history cutoff.",
  unauthenticated: "Sign in to access workspace history.",
  forbidden: "Workspace history access is unavailable.",
  unavailable: "Workspace history is unavailable.",
};

export class WorkspaceHistoryError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "WorkspaceHistoryError";
  }
}

async function responseRows(
  response: Response,
  limits: { bytes: number; rows: number },
): Promise<unknown[]> {
  const mime = response.headers.get("content-type")?.split(";")[0].trim();
  const length = response.headers.get("content-length");
  if (
    !response.body ||
    mime?.toLowerCase() !== "application/json" ||
    (length !== null &&
      (!/^\d+$/u.test(length) || Number(length) > limits.bytes))
  ) {
    void response.body?.cancel().catch(() => {});
    throw new WorkspaceHistoryError("unavailable");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const parts: string[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limits.bytes) throw new WorkspaceHistoryError("unavailable");
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    const data: unknown = JSON.parse(parts.join(""));
    if (!Array.isArray(data) || data.length > limits.rows)
      throw new WorkspaceHistoryError("unavailable");
    return data;
  } catch {
    void reader.cancel().catch(() => {});
    throw new WorkspaceHistoryError("unavailable");
  } finally {
    reader.releaseLock();
  }
}

function requireCompleteResponse(response: Response, length: number) {
  const expectedRange = length === 0 ? "*/0" : `0-${length - 1}/${length}`;
  const applied = response.headers
    .get("preference-applied")
    ?.split(",")
    .map((value) => value.trim())
    .filter(
      (value) => value.startsWith("count=") || value.startsWith("timezone="),
    );
  if (
    applied?.length !== 2 ||
    !applied.includes("count=exact") ||
    !applied.includes("timezone=UTC") ||
    response.headers.get("content-range") !== expectedRange
  ) {
    throw new WorkspaceHistoryError("unavailable");
  }
}

async function openWorkspaceHistoryRead(
  {
    companyId,
    workspaceScope,
    includePrivileged,
  }: z.output<typeof inputSchema>,
  expectedUserId?: string,
) {
  const signal = AbortSignal.timeout(deadlineMs);
  const config = supabaseConfig();
  if (!config) throw new WorkspaceHistoryError("unavailable");
  const { url: origin, key } = config;
  const session = await getVaultSession(signal);
  if (session.status !== "authorized")
    throw new WorkspaceHistoryError(session.status);
  if (
    session.companyId !== companyId ||
    (expectedUserId !== undefined && session.userId !== expectedUserId)
  )
    throw new WorkspaceHistoryError("forbidden");
  const { bearer, expiry } = session;
  const userId = storedId.parse(session.userId);

  function requireLiveSession() {
    signal.throwIfAborted();
    if (expiry <= Date.now())
      throw new WorkspaceHistoryError("unauthenticated");
  }

  async function request(
    resource: "memberships" | "events",
    params: URLSearchParams,
  ) {
    requireLiveSession();
    const url = new URL(`/rest/v1/${resource}`, origin);
    url.search = params.toString();
    const response = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      headers: {
        Accept: "application/json",
        apikey: key,
        Authorization: bearer,
        "Cache-Control": "no-store",
        Prefer:
          resource === "events"
            ? "handling=strict, timezone=UTC, count=exact"
            : "handling=strict, timezone=UTC",
      },
      signal,
    });
    // PostgREST returns 206 for a limited selection whose exact total exceeds the page.
    if (response.status !== 200) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 401)
        throw new WorkspaceHistoryError("unauthenticated");
      if (response.status === 403) throw new WorkspaceHistoryError("forbidden");
      throw new WorkspaceHistoryError("unavailable");
    }
    return response;
  }

  async function requireWorkspaceAccess() {
    const response = await request(
      "memberships",
      new URLSearchParams({
        select: "id,company_id,user_id,role,workspace_scopes,updated_at",
        company_id: `eq.${companyId}`,
        user_id: `eq.${userId}`,
        limit: "2",
      }),
    );
    const [membership] = z
      .array(historyMembershipRow)
      .parse(await responseRows(response, { bytes: 8 * 1024, rows: 1 }));
    requireLiveSession();
    if (!membership) throw new WorkspaceHistoryError("forbidden");
    if (membership.company_id !== companyId || membership.user_id !== userId)
      throw new WorkspaceHistoryError("unavailable");
    const view = roleViewSchema.parse({
      role: membership.role,
      workspace_scopes: membership.workspace_scopes,
    });
    if (
      !getWorkspace(view, workspaceScope) ||
      (includePrivileged &&
        (workspaceScope !== "legal" || !canViewPrivileged(view, "legal")))
    ) {
      throw new WorkspaceHistoryError("forbidden");
    }
    return membership;
  }

  return { userId, request, requireWorkspaceAccess };
}

function requireSameGrant(
  initial: z.output<typeof historyMembershipRow>,
  current: z.output<typeof historyMembershipRow>,
) {
  if (initial.id !== current.id || initial.updated_at !== current.updated_at)
    throw new WorkspaceHistoryError("unavailable");
}

async function readAuthorizedWorkspaceHistory(input: unknown) {
  const selection = inputSchema.safeParse(input);
  if (!selection.success) throw new WorkspaceHistoryError("invalid_request");
  const { companyId, workspaceScope, cutoff, includePrivileged } =
    selection.data;

  try {
    const { userId, request, requireWorkspaceAccess } =
      await openWorkspaceHistoryRead(selection.data);
    const initialMembership = await requireWorkspaceAccess();

    const kinds = [
      ...vaultHistoryEventKinds,
      ...(workspaceScope === "record" ? companyRecordHistoryEventKinds : []),
      ...(workspaceScope === "compliance" ? obligationHistoryEventKinds : []),
    ];
    const params = new URLSearchParams({
      select: projection,
      company_id: `eq.${companyId}`,
      workspace_scope: `eq.${workspaceScope}`,
      kind: `in.(${kinds.join(",")})`,
      created_at: `lte.${cutoff}`,
      order: "created_at.asc,id.asc",
      limit: String(eventLimit),
    });
    if (!includePrivileged) params.set("privileged", "eq.false");
    const response = await request("events", params);
    const data = await responseRows(response, {
      bytes: 4 * 1024 * 1024,
      rows: eventLimit,
    });
    requireCompleteResponse(response, data.length);
    const rows = z.array(eventRow).parse(data);

    const orderKeys = new Map<string, string>();
    for (const row of rows) {
      const instant = utcTimestamp.parse(row.created_at);
      if (
        row.company_id !== companyId ||
        row.workspace_scope !== workspaceScope ||
        (!includePrivileged && row.privileged) ||
        !kinds.includes(row.kind) ||
        instant > cutoff ||
        orderKeys.has(row.id)
      ) {
        throw new WorkspaceHistoryError("unavailable");
      }
      orderKeys.set(row.id, `${instant}/${row.id}`);
    }

    const vault = replayVaultHistory({
      ...selection.data,
      events: rows.filter(({ kind }) => kind.startsWith("vault.")),
    });
    const companyRecord =
      workspaceScope === "record"
        ? replayCompanyRecordHistory({
            companyId,
            cutoff,
            events: rows.filter(({ kind }) => kind.startsWith("record.")),
          })
        : null;
    const compliance =
      workspaceScope === "compliance"
        ? replayObligationHistory({
            companyId,
            cutoff,
            events: rows.filter(({ kind }) => kind.startsWith("compliance.")),
          })
        : null;
    const events = [
      ...vault.timeline,
      ...(companyRecord?.timeline ?? []),
      ...(compliance?.timeline ?? []),
    ];
    if (events.length !== rows.length)
      throw new WorkspaceHistoryError("unavailable");

    const timeline = events
      .map((event) => {
        const key = orderKeys.get(event.id);
        if (key === undefined) throw new WorkspaceHistoryError("unavailable");
        return { event, key };
      })
      .sort((left, right) =>
        left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
      )
      .map(({ event }) => event);
    // An exact total can omit rows if RLS saw a reduced grant during the event read.
    requireSameGrant(initialMembership, await requireWorkspaceAccess());
    return {
      history: {
        companyId,
        workspaceScope,
        cutoff,
        timeline,
        vault,
        companyRecord,
        compliance,
      },
      userId,
      async recheckAccess() {
        try {
          const current = await openWorkspaceHistoryRead(
            selection.data,
            userId,
          );
          requireSameGrant(
            initialMembership,
            await current.requireWorkspaceAccess(),
          );
        } catch (error) {
          if (error instanceof WorkspaceHistoryError) throw error;
          throw new WorkspaceHistoryError("unavailable");
        }
      },
    };
  } catch (error) {
    if (error instanceof WorkspaceHistoryError) throw error;
    throw new WorkspaceHistoryError("unavailable");
  }
}

export async function readWorkspaceHistory(input: unknown) {
  return (await readAuthorizedWorkspaceHistory(input)).history;
}

/** Keep derived details server-side until the original grant is verified again. */
export async function withWorkspaceHistory<T>(
  input: unknown,
  select: (
    history: Awaited<ReturnType<typeof readWorkspaceHistory>>,
    userId: string,
  ) => Promise<T>,
): Promise<T> {
  const { history, userId, recheckAccess } =
    await readAuthorizedWorkspaceHistory(input);
  const result = await select(history, userId);
  await recheckAccess();
  return result;
}
