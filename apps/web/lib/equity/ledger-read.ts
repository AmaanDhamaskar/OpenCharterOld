import "server-only";

import {
  getEquityPermissions,
  membershipRoleSchema,
  workspaceAssignmentSchema,
  workspaceScopesSchema,
} from "@opencharter/core";
import { z } from "zod";
import { membershipTimestampSchema } from "../auth/access-inputs";
import { supabaseConfig } from "../auth/config";
import { getVaultSession } from "../auth/session";
import { createSessionClient } from "../auth/supabase";
import { storedId } from "../compliance/schemas";
import {
  EquityLedgerReadError,
  readExactRows,
  type RowBounds,
  unavailable,
} from "./ledger-response";

export { EquityLedgerReadError } from "./ledger-response";

const deadlineMs = 10_000;
const pageSize = 250;
const ledgerRowLimit = 5_000;
const membershipByteLimit = 8 * 1024;
const ledgerByteLimit = 16 * 1024 * 1024;

const inputSchema = z.strictObject({
  companyId: z.guid().toLowerCase(),
  userId: z.guid().toLowerCase(),
});
// Keep the UTC timestamptz spelling and all microseconds from the Data API.
const membershipVersionSchema = membershipTimestampSchema
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .refine((value) => !value.startsWith("0000-"));
const membershipSchema = z.strictObject({
  company_id: storedId,
  user_id: storedId,
  id: storedId,
  updated_at: membershipVersionSchema,
  role: membershipRoleSchema,
  workspace_scopes: workspaceScopesSchema,
});
const revisionSchema = z
  .string()
  .regex(/^[1-9]\d{0,18}$/u)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const identitySchema = z.strictObject({
  company_id: storedId,
  id: storedId,
  ledger_revision: revisionSchema,
  position: z.int().positive().max(2_147_483_647),
});
const objectType = z.string().min(1);
const payloadIdentity = z.object({ id: z.string(), object_type: objectType });
type OcfJson = z.infer<ReturnType<typeof z.json>>;
type OcfPayload = Record<string, OcfJson> & z.infer<typeof payloadIdentity>;
const objectSchema = identitySchema
  .extend({
    source: z.enum(["native", "external"]),
    object_type: objectType,
    ocf_id: z.string(),
    // JSON.parse supplies JSON values. Validate the OCF identity without rebuilding the payload.
    payload: z.custom<OcfPayload>(
      (value) => payloadIdentity.safeParse(value).success,
    ),
  })
  .refine(
    ({ payload, object_type, ocf_id }) =>
      payload.id === ocf_id && payload.object_type === object_type,
  );

type LedgerObject = z.infer<typeof objectSchema>;
type Identity = z.infer<typeof identitySchema>;
type Input = z.infer<typeof inputSchema>;
const identityColumns = "company_id,id,ledger_revision::text,position";
const objectColumns = `${identityColumns},source,object_type,ocf_id,payload`;

function sameIdentity(left: Identity | undefined, right: Identity | undefined) {
  return (
    left?.id === right?.id &&
    left?.ledger_revision === right?.ledger_revision &&
    left?.position === right?.position
  );
}

function isNext(previous: LedgerObject | undefined, current: LedgerObject) {
  if (!previous)
    return current.ledger_revision === "1" && current.position === 1;
  if (previous.ledger_revision === current.ledger_revision) {
    return (
      previous.source === current.source &&
      current.position === previous.position + 1
    );
  }
  return (
    BigInt(current.ledger_revision) === BigInt(previous.ledger_revision) + 1n &&
    current.position === 1
  );
}

async function openRead({ companyId, userId }: Input, signal: AbortSignal) {
  const config = supabaseConfig();
  if (!config) throw unavailable();
  const { url: origin, key } = config;

  async function verifySession() {
    signal.throwIfAborted();
    const session = await getVaultSession(signal);
    signal.throwIfAborted();
    if (session.status !== "authorized")
      throw new EquityLedgerReadError(session.status);
    if (session.companyId !== companyId || session.userId !== userId) {
      throw new EquityLedgerReadError("forbidden");
    }
    return session;
  }

  const { bearer, expiry } = await verifySession();

  function requireLiveSession() {
    signal.throwIfAborted();
    if (expiry <= Date.now())
      throw new EquityLedgerReadError("unauthenticated");
  }

  async function request<S extends z.ZodType>(
    resource: "memberships" | "ocf_objects",
    query: Record<string, string>,
    shape: S,
    bounds: RowBounds,
  ) {
    requireLiveSession();
    const url = new URL(`/rest/v1/${resource}`, origin);
    url.search = new URLSearchParams({
      ...query,
      company_id: `eq.${companyId}`,
    }).toString();
    const response = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      headers: {
        Accept: "application/json",
        apikey: key,
        Authorization: bearer,
        "Cache-Control": "no-store",
        Prefer: "handling=strict, timezone=UTC, count=exact",
      },
      signal,
    });
    const result = await readExactRows(response, shape, bounds, signal);
    requireLiveSession();
    return result;
  }

  async function readGrant() {
    const {
      rows: [grant],
    } = await request(
      "memberships",
      {
        select: "company_id,user_id,id,updated_at,role,workspace_scopes",
        user_id: `eq.${userId}`,
        limit: "1",
      },
      membershipSchema,
      { offset: 0, limit: 1, totalLimit: 1, bytes: membershipByteLimit },
    );
    if (!grant) throw new EquityLedgerReadError("forbidden");
    if (grant.company_id !== companyId || grant.user_id !== userId)
      throw unavailable();
    const assignment = workspaceAssignmentSchema.parse({
      role: grant.role,
      workspace_scopes: grant.workspace_scopes,
    });
    if (!getEquityPermissions(assignment).canReadLedger) {
      throw new EquityLedgerReadError("forbidden");
    }
    return grant;
  }

  async function readHead() {
    const {
      rows: [head],
      total,
    } = await request(
      "ocf_objects",
      {
        select: identityColumns,
        order: "ledger_revision.desc,position.desc",
        limit: "1",
      },
      identitySchema,
      {
        offset: 0,
        limit: 1,
        totalLimit: ledgerRowLimit,
        bytes: membershipByteLimit,
      },
    );
    if (
      head &&
      (head.company_id !== companyId ||
        BigInt(head.ledger_revision) > BigInt(total) ||
        head.position > total)
    ) {
      throw unavailable();
    }
    return { head, total };
  }

  const grant = await readGrant();
  const { head, total } = await readHead();
  const objects: LedgerObject[] = [];
  const rowIds = new Set<string>();
  const ocfIds = new Set<string>();
  let bytesRemaining = ledgerByteLimit;
  for (let offset = 0; head && offset < total; offset += pageSize) {
    const {
      rows,
      bytes,
      total: pageTotal,
    } = await request(
      "ocf_objects",
      {
        select: objectColumns,
        ledger_revision: `lte.${head.ledger_revision}`,
        order: "ledger_revision.asc,position.asc",
        limit: String(pageSize),
        offset: String(offset),
      },
      objectSchema,
      {
        offset,
        limit: pageSize,
        totalLimit: ledgerRowLimit,
        bytes: bytesRemaining,
      },
    );
    if (pageTotal !== total) throw unavailable();
    bytesRemaining -= bytes;
    for (const row of rows) {
      if (
        row.company_id !== companyId ||
        rowIds.has(row.id) ||
        ocfIds.has(row.ocf_id) ||
        !isNext(objects.at(-1), row)
      ) {
        throw unavailable();
      }
      rowIds.add(row.id);
      ocfIds.add(row.ocf_id);
      objects.push(row);
    }
  }
  if (objects.length !== total || !sameIdentity(head, objects.at(-1)))
    throw unavailable();

  const currentSession = await verifySession();
  if (currentSession.bearer !== bearer || currentSession.expiry !== expiry) {
    throw new EquityLedgerReadError("unauthenticated");
  }

  async function confirmSnapshot() {
    const current = await readHead();
    const currentGrant = await readGrant();
    if (
      current.total !== total ||
      !sameIdentity(current.head, head) ||
      currentGrant.id !== grant.id ||
      currentGrant.updated_at !== grant.updated_at ||
      currentGrant.role !== grant.role ||
      currentGrant.workspace_scopes.join() !== grant.workspace_scopes.join()
    ) {
      throw new EquityLedgerReadError("changed");
    }
  }

  // The append-only ledger and M2-T58's non-repeating (id, updated_at) grant
  // identity make matching reads on both sides of Auth evidence of one snapshot.
  await confirmSnapshot();
  const client = await createSessionClient(signal);
  if (!client) throw unavailable();
  requireLiveSession();
  // PostgREST can accept an unexpired bearer after Auth revokes its session.
  const { data, error } = await client.auth.getUser(
    bearer.slice("Bearer ".length),
  );
  requireLiveSession();
  if (error || data.user?.id !== userId) {
    throw new EquityLedgerReadError("unauthenticated");
  }
  await confirmSnapshot();
  return { companyId, revision: head?.ledger_revision ?? "0", objects };
}

export async function readEquityLedger(input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new EquityLedgerReadError("invalid_request");

  const controller = new AbortController();
  const signal = controller.signal;
  const deadline = performance.now() + deadlineMs;
  const timedOut = new EquityLedgerReadError("timeout");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(timedOut);
        controller.abort();
      }, deadlineMs);
    });
    const result = await Promise.race([timeout, openRead(parsed.data, signal)]);
    if (performance.now() >= deadline) {
      controller.abort();
      throw timedOut;
    }
    return result;
  } catch (error) {
    throw error instanceof EquityLedgerReadError ? error : unavailable();
  } finally {
    clearTimeout(timer);
  }
}
