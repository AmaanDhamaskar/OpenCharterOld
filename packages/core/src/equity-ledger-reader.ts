import { z } from "zod";
import {
  readPostedEquityEvidence,
  type DecodeEquityEvidenceJson,
} from "./equity-ledger-evidence.ts";
import {
  EquityLedgerReadError,
  readExactRows,
  type RowBounds,
  storedId,
  unavailable,
} from "./equity-ledger-response.ts";
import { getEquityPermissions } from "./equity-permissions.ts";
import {
  membershipRoleSchema,
  workspaceAssignmentSchema,
  workspaceScopesSchema,
} from "./roles.ts";

export { EquityLedgerReadError } from "./equity-ledger-response.ts";
export type { DecodeEquityEvidenceJson } from "./equity-ledger-evidence.ts";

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
const membershipVersionSchema = z.iso
  .datetime({ offset: true })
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
const boundSelectionSchema = inputSchema.extend({
  membershipId: storedId,
  membershipUpdatedAt: membershipVersionSchema,
  role: membershipRoleSchema,
  workspaceScopes: workspaceScopesSchema,
  revision: z.union([z.literal("0"), revisionSchema]),
});
const boundInputSchema = z.discriminatedUnion("mode", [
  inputSchema.extend({ mode: z.literal("initial") }),
  z.strictObject({
    mode: z.literal("continuation"),
    selection: boundSelectionSchema,
  }),
]);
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
type BoundSelection = z.infer<typeof boundSelectionSchema>;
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

export type OpenEquityLedgerSession = (
  selection: Readonly<Input>,
  signal: AbortSignal,
  checkDeadline: () => void,
) => Promise<{
  url: string;
  key: string;
  bearer: string;
  expiry: number;
  requestFetch?: typeof fetch;
  expectedGrant?: z.infer<typeof membershipSchema>;
  recheckSession?: () => Promise<void>;
  verifyBearer: () => Promise<void>;
}>;

function sameGrant(
  left: z.infer<typeof membershipSchema>,
  right: z.infer<typeof membershipSchema>,
) {
  return (
    left.company_id === right.company_id &&
    left.user_id === right.user_id &&
    left.id === right.id &&
    left.updated_at === right.updated_at &&
    left.role === right.role &&
    left.workspace_scopes.join() === right.workspace_scopes.join()
  );
}

async function openRead(
  selection: Input,
  openSession: OpenEquityLedgerSession,
  signal: AbortSignal,
  checkDeadline: () => void,
  decodeEvidenceJson?: DecodeEquityEvidenceJson,
  expected?: BoundSelection,
) {
  checkDeadline();
  const { companyId, userId } = selection;
  const {
    url: origin,
    key,
    bearer,
    expiry,
    requestFetch = fetch,
    expectedGrant,
    recheckSession,
    verifyBearer,
  } = await openSession(selection, signal, checkDeadline);
  const boundGrant = expectedGrant && membershipSchema.parse(expectedGrant);

  function requireLiveSession() {
    checkDeadline();
    if (expiry <= Date.now())
      throw new EquityLedgerReadError("unauthenticated");
  }

  const requestOptions = {
    cache: "no-store",
    redirect: "error",
    headers: {
      Accept: "application/json",
      apikey: key,
      Authorization: bearer,
      "Cache-Control": "no-store",
    },
    signal,
  } as const;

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
    const response = await requestFetch(url, {
      ...requestOptions,
      headers: {
        ...requestOptions.headers,
        Prefer: "handling=strict, timezone=UTC, count=exact",
      },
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
  if (
    (boundGrant && !sameGrant(grant, boundGrant)) ||
    (expected &&
      !sameGrant(grant, {
        company_id: companyId,
        user_id: userId,
        id: expected.membershipId,
        updated_at: expected.membershipUpdatedAt,
        role: expected.role,
        workspace_scopes: expected.workspaceScopes,
      }))
  ) {
    throw new EquityLedgerReadError("changed");
  }
  const { head, total } = await readHead();
  const revision = head?.ledger_revision ?? "0";
  if (expected && revision !== expected.revision) {
    throw new EquityLedgerReadError("changed");
  }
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

  const postedEvidence =
    decodeEvidenceJson &&
    (await readPostedEquityEvidence(objects, grant, decodeEvidenceJson, {
      origin,
      request: requestOptions,
      requestFetch,
      requireLiveSession,
    }));

  async function confirmSnapshot() {
    const current = await readHead();
    const currentGrant = await readGrant();
    if (
      current.total !== total ||
      !sameIdentity(current.head, head) ||
      !sameGrant(currentGrant, grant)
    ) {
      throw new EquityLedgerReadError("changed");
    }
  }

  async function recheckAuthority() {
    requireLiveSession();
    await recheckSession?.();
    // The append-only ledger and M2-T58's non-repeating (id, updated_at) grant
    // identity make matching reads on both sides of Auth evidence of one snapshot.
    await confirmSnapshot();
    requireLiveSession();
    await verifyBearer();
    requireLiveSession();
    await confirmSnapshot();
    requireLiveSession();
  }

  await recheckAuthority();
  return {
    snapshot: { companyId, revision, objects },
    selection: Object.freeze({
      companyId,
      userId,
      membershipId: grant.id,
      membershipUpdatedAt: grant.updated_at,
      role: grant.role,
      workspaceScopes: Object.freeze([...grant.workspace_scopes]),
      revision,
    }),
    postedEvidence,
    recheckAuthority,
    requireLiveSession,
  };
}

type VerifiedRead = Awaited<ReturnType<typeof openRead>>;

function parseSelection(input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new EquityLedgerReadError("invalid_request");
  return parsed.data;
}

async function readSnapshot<T>(
  selection: Input,
  openSession: OpenEquityLedgerSession,
  complete: (read: VerifiedRead, signal: AbortSignal) => T | Promise<T>,
  parentSignal?: AbortSignal,
  decodeEvidenceJson?: DecodeEquityEvidenceJson,
  expected?: BoundSelection,
) {
  if (parentSignal?.aborted) throw unavailable();

  const controller = new AbortController();
  const { signal } = controller;
  const deadline = performance.now() + deadlineMs;
  const timedOut = new EquityLedgerReadError("timeout");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  function checkDeadline() {
    if (performance.now() >= deadline) {
      controller.abort();
      throw timedOut;
    }
    signal.throwIfAborted();
  }

  async function exchange() {
    const read = await openRead(
      selection,
      openSession,
      signal,
      checkDeadline,
      decodeEvidenceJson,
      expected,
    );
    checkDeadline();
    return complete(read, signal);
  }

  try {
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => {
        reject(unavailable());
        controller.abort();
      };
      parentSignal?.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => {
        reject(timedOut);
        controller.abort();
      }, deadlineMs);
    });
    const result = await Promise.race([interrupted, exchange()]);
    checkDeadline();
    return result;
  } catch (error) {
    if (parentSignal?.aborted) throw unavailable();
    if (performance.now() >= deadline) {
      controller.abort();
      throw timedOut;
    }
    throw error instanceof EquityLedgerReadError ? error : unavailable();
  } finally {
    clearTimeout(timer);
    if (onAbort) parentSignal?.removeEventListener("abort", onAbort);
  }
}

// Both adapters supply a trusted, caller-scoped session and verify the same
// bearer at the snapshot anchor. The snapshot contains no session material.
export async function readEquityLedgerSnapshot(
  input: unknown,
  openSession: OpenEquityLedgerSession,
  signal?: AbortSignal,
) {
  return readSnapshot(
    parseSelection(input),
    openSession,
    ({ snapshot }) => snapshot,
    signal,
  );
}

export async function readEquityLedgerSnapshotWithEvidence(
  input: unknown,
  openSession: OpenEquityLedgerSession,
  decodeEvidenceJson: DecodeEquityEvidenceJson,
  signal?: AbortSignal,
) {
  if (typeof decodeEvidenceJson !== "function") throw unavailable();
  return readSnapshot(
    parseSelection(input),
    openSession,
    ({ snapshot, postedEvidence }) => {
      if (!postedEvidence) throw unavailable();
      return { ...snapshot, postedEvidence };
    },
    signal,
    decodeEvidenceJson,
  );
}

type BoundRead = Pick<
  VerifiedRead,
  "snapshot" | "selection" | "postedEvidence"
>;
type ReadActivity = {
  signal: AbortSignal;
  checkActive: () => void;
  recheckAuthority: () => Promise<void>;
};

// Server adapters supply the session and complete their work within the same deadline.
export async function readBoundEquityLedgerSnapshot<T>(
  input: unknown,
  openSession: OpenEquityLedgerSession,
  complete: (read: BoundRead, activity: ReadActivity) => T | Promise<T>,
  signal?: AbortSignal,
  decodeEvidenceJson?: DecodeEquityEvidenceJson,
) {
  const parsed = boundInputSchema.safeParse(input);
  if (!parsed.success) throw new EquityLedgerReadError("invalid_request");
  if (
    decodeEvidenceJson !== undefined &&
    typeof decodeEvidenceJson !== "function"
  )
    throw unavailable();
  const selection =
    parsed.data.mode === "initial" ? parsed.data : parsed.data.selection;
  const { companyId, userId } = selection;
  return readSnapshot(
    { companyId, userId },
    openSession,
    (
      {
        snapshot,
        selection,
        postedEvidence,
        recheckAuthority,
        requireLiveSession,
      },
      readSignal,
    ) =>
      complete(
        { snapshot, selection, postedEvidence },
        {
          signal: readSignal,
          checkActive: requireLiveSession,
          recheckAuthority,
        },
      ),
    signal,
    decodeEvidenceJson,
    parsed.data.mode === "continuation" ? parsed.data.selection : undefined,
  );
}
