import {
  deriveAgentRunGrant,
  membershipRoleSchema,
  parseAgentToolCall,
  reviewRequestSchema,
  vaultSearchLimits,
  workspaceScopeSchema,
  workspaceScopesSchema,
  type AgentRunGrant,
  type ReviewRequest,
} from "@opencharter/core";
import { z } from "zod";
import { statusReceipt } from "../../../documents/review-rpc-schema.ts";
import { verifyEquityUser } from "../../../equity-session.ts";
import { createSelectionTransport, unavailable } from "./transport.ts";

const maxDocuments = vaultSearchLimits.documents;
const maxPages = 8;
const deadlineMs = 25_000;
const id = z.guid().refine((value) => value === value.toLowerCase());
const scopeSchema = z.strictObject({
  companyId: id,
  userId: id,
  membershipId: id,
  membershipUpdatedAt: z.string().max(27),
  workspace: workspaceScopeSchema,
});
const exactVersion = z.strictObject({ documentId: id, versionId: id });
const headSchema = z.strictObject({
  id,
  company_id: id,
  document_id: id,
  media_type: z.string().max(127),
});
const documentSchema = z.strictObject({
  id,
  company_id: id,
  workspace_scope: workspaceScopeSchema,
  privileged: z.literal(false),
  head: z.tuple([headSchema]),
});
const membershipSchema = z.strictObject({
  id,
  company_id: id,
  user_id: id,
  updated_at: z
    .string()
    .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?\+00:00$/u)
    .pipe(z.iso.datetime({ offset: true })),
  role: membershipRoleSchema,
  workspace_scopes: workspaceScopesSchema,
});
const snapshotRows = z.tuple([
  membershipSchema.extend({
    company: z.strictObject({
      id,
      documents: z.array(documentSchema).max(maxDocuments + 1),
    }),
  }),
]);
const membershipRows = z.tuple([membershipSchema]);
const missingStatus = z.object({ code: z.literal("P0002") });
const membershipColumns =
  "id,company_id,user_id,updated_at,role,workspace_scopes";
const documentColumns = "id,company_id,workspace_scope,privileged";
const head =
  "head:document_versions!document_versions_company_id_document_id_fkey";
const company = "company:companies!memberships_company_id_fkey";
const documents = "documents!documents_company_id_fkey";
// Match the extractor's supported source formats. A sealed or unsupported
// representation cannot become an agent source merely by appearing in a catalog.
const extractable = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
const vaultPermission = { tool: "read_vault", input: { query: "vault" } };

type Scope = Readonly<z.infer<typeof scopeSchema>>;
type ExactVersion = Readonly<z.infer<typeof exactVersion>>;
type DocumentRow = z.infer<typeof documentSchema>;
type DocumentSelection = { ids: readonly string[] } | { after: string | null };

function boundScope(grant: AgentRunGrant): Scope {
  const { companyId, userId, membershipId, membershipUpdatedAt, workspace } =
    grant;
  return Object.freeze({
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    workspace,
  });
}

function toUtc(value: string) {
  const [seconds, fraction = ""] = value.slice(0, -6).split(".");
  return seconds + "." + fraction.padEnd(6, "0") + "Z";
}

function snapshotParams(scope: Scope, selection?: DocumentSelection) {
  const params = new URLSearchParams({
    company_id: `eq.${scope.companyId}`,
    user_id: `eq.${scope.userId}`,
    id: `eq.${scope.membershipId}`,
    limit: "2",
    select: membershipColumns,
  });
  if (!selection) return params;

  params.set(
    "select",
    `${membershipColumns},${company}(id,${documents}(${documentColumns},${head}(id,company_id,document_id,media_type)))`,
  );
  params.set("company.documents.company_id", `eq.${scope.companyId}`);
  params.set("company.documents.workspace_scope", `eq.${scope.workspace}`);
  params.set("company.documents.privileged", "eq.false");
  params.set("company.documents.order", "id.asc");
  params.set("company.documents.head.order", "version_number.desc");
  params.set("company.documents.head.limit", "1");
  if ("ids" in selection) {
    params.set("company.documents.id", `in.(${selection.ids.join(",")})`);
    params.set("company.documents.limit", String(selection.ids.length + 1));
  } else {
    if (selection.after !== null)
      params.set("company.documents.id", `gt.${selection.after}`);
    params.set("company.documents.limit", String(maxDocuments + 1));
  }

  return params;
}

function matchesDocuments(
  rows: readonly DocumentRow[],
  scope: Scope,
  selection: DocumentSelection,
) {
  const headIds = new Set(rows.map(({ head: [version] }) => version.id));
  if (headIds.size !== rows.length) return false;
  return rows.every((row, index) => {
    const [version] = row.head;
    return (
      row.company_id === scope.companyId &&
      row.workspace_scope === scope.workspace &&
      version.company_id === scope.companyId &&
      version.document_id === row.id &&
      (index === 0 || rows[index - 1].id < row.id) &&
      ("ids" in selection
        ? selection.ids.includes(row.id)
        : selection.after === null || row.id > selection.after)
    );
  });
}

function matchesVersion(rows: readonly DocumentRow[], source: ExactVersion) {
  return rows.some(
    ({ id, head: [version] }) =>
      id === source.documentId &&
      version.id === source.versionId &&
      extractable.has(version.media_type),
  );
}

/** Build private T24 selection using the original interactive grant and actor bearer. */
export function createVaultSelection(
  env: NodeJS.ProcessEnv,
  grant: AgentRunGrant,
  accessToken: string,
) {
  const transport = createSelectionTransport(env);
  if (
    !transport ||
    !parseAgentToolCall(grant, vaultPermission) ||
    typeof accessToken !== "string" ||
    accessToken.length > 8192
  ) {
    return null;
  }

  const request = transport;
  const scope = boundScope(grant);
  const { kind, task } = grant;

  async function snapshot(signal: AbortSignal, selection?: DocumentSelection) {
    const user = await verifyEquityUser(
      (_path, token, signal) => request("user", token, signal),
      accessToken,
      scope.userId,
      signal,
    );
    if (user.status !== 200) throw unavailable();
    const response = await request(
      "membership",
      accessToken,
      signal,
      snapshotParams(scope, selection),
    );
    const data = response.data;
    let rows: DocumentRow[] = [];
    let membership: z.infer<typeof membershipSchema>;
    if (selection) {
      const [entry] = snapshotRows.parse(data);
      membership = entry;
      rows = entry.company.documents;
      if (
        entry.company.id !== scope.companyId ||
        !matchesDocuments(rows, scope, selection)
      ) {
        throw unavailable();
      }
    } else {
      [membership] = membershipRows.parse(data);
    }

    const authority = {
      companyId: scope.companyId,
      userId: user.id,
      access: "membership" as const,
      membership: {
        companyId: membership.company_id,
        userId: membership.user_id,
        id: membership.id,
        updatedAt: toUtc(membership.updated_at),
        role: membership.role,
        workspace_scopes: membership.workspace_scopes,
      },
    };
    const current = deriveAgentRunGrant(authority, { ...scope, kind, task });
    signal.throwIfAborted();
    if (
      !current ||
      !parseAgentToolCall(current, vaultPermission) ||
      user.expiry <= Date.now()
    ) {
      throw unavailable();
    }
    return { authority, rows, expiry: user.expiry };
  }

  async function readyPageCount(source: ExactVersion, signal: AbortSignal) {
    const response = await request("status", accessToken, signal, undefined, {
      p_company_id: scope.companyId,
      p_actor_id: scope.userId,
      p_document_id: source.documentId,
      p_version_id: source.versionId,
    });
    signal.throwIfAborted();
    if (response.status !== 200) {
      if (missingStatus.safeParse(response.data).success) return null;
      throw unavailable();
    }
    const status = statusReceipt.parse(response.data);
    if (
      status.company_id !== scope.companyId ||
      status.document_id !== source.documentId ||
      status.document_version_id !== source.versionId
    ) {
      throw unavailable();
    }
    return status.is_current && status.status === "ready"
      ? status.page_count
      : null;
  }

  async function withScope<T>(
    input: Scope,
    signal: AbortSignal,
    operation: (
      signal: AbortSignal,
      active: (expiry: number) => void,
    ) => Promise<T>,
  ) {
    const deadline = performance.now() + deadlineMs;
    try {
      const requested = scopeSchema.parse(input);
      if (
        requested.companyId !== scope.companyId ||
        requested.userId !== scope.userId ||
        requested.membershipId !== scope.membershipId ||
        requested.membershipUpdatedAt !== scope.membershipUpdatedAt ||
        requested.workspace !== scope.workspace
      ) {
        throw unavailable();
      }
      const bounded = AbortSignal.any([
        signal,
        AbortSignal.timeout(deadlineMs),
      ]);
      let expiresAt = Infinity;
      const active = (expiry = expiresAt) => {
        bounded.throwIfAborted();
        expiresAt = Math.min(expiresAt, expiry);
        if (performance.now() >= deadline || Date.now() >= expiresAt)
          throw unavailable();
      };
      active();
      const result = await operation(bounded, active);
      active();
      return result;
    } catch {
      throw unavailable();
    }
  }

  async function verifyVersions(
    sources: readonly ExactVersion[],
    signal: AbortSignal,
    active: (expiry: number) => void,
  ) {
    const versions = new Map(
      sources.map((source) => [source.documentId, source]),
    );
    if (
      versions.size > maxDocuments ||
      sources.some(
        ({ documentId, versionId }) =>
          versions.get(documentId)?.versionId !== versionId,
      )
    ) {
      throw unavailable();
    }
    const selection = versions.size ? { ids: [...versions.keys()] } : undefined;
    const before = await snapshot(signal, selection);
    const counts = new Map<string, number>();
    for (const source of versions.values()) {
      if (!matchesVersion(before.rows, source)) throw unavailable();
      active(before.expiry);
      const pageCount = await readyPageCount(source, signal);
      if (pageCount === null) throw unavailable();
      counts.set(source.documentId, pageCount);
    }
    const after = selection ? await snapshot(signal, selection) : before;
    if (!sources.every((source) => matchesVersion(after.rows, source)))
      throw unavailable();
    active(after.expiry);
    return { ...after, counts };
  }

  const classification = Object.freeze({
    workspace: scope.workspace,
    privileged: false,
    sealed: false,
    current: true,
    status: "ready",
  } as const);

  return {
    checkAccess(
      input: Scope,
      pages: readonly ReviewRequest[],
      signal: AbortSignal,
    ) {
      return withScope(input, signal, async (bounded, active) => {
        if (!Array.isArray(pages) || pages.length > maxPages)
          throw unavailable();
        const requested = z.array(reviewRequestSchema).parse(pages);
        const { authority, counts, expiry } = await verifyVersions(
          requested,
          bounded,
          active,
        );
        const sources = requested.map((page) => {
          if (page.page > (counts.get(page.documentId) ?? 0))
            throw unavailable();
          return { ...page, ...classification };
        });
        active(expiry);
        return { scope, authority, sources };
      });
    },

    checkVersion(input: Scope, source: ExactVersion, signal: AbortSignal) {
      return withScope(input, signal, async (bounded, active) => {
        const version = exactVersion.parse(source);
        const { counts, expiry } = await verifyVersions(
          [version],
          bounded,
          active,
        );
        const pageCount = counts.get(version.documentId);
        if (pageCount === undefined) throw unavailable();
        const result = { ...version, ...classification, pageCount };
        active(expiry);
        return result;
      });
    },

    selectCandidates(
      input: Scope,
      afterDocumentId: string | null,
      signal: AbortSignal,
    ) {
      return withScope(input, signal, async (bounded, active) => {
        const after = id.nullable().parse(afterDocumentId);
        const before = await snapshot(bounded, { after });
        const window = before.rows.slice(0, maxDocuments);
        const last = window.at(-1);
        // A gateway row cap can hide the embedded lookahead row.
        const hasMore =
          before.rows.length > maxDocuments ||
          (last !== undefined &&
            (await snapshot(bounded, { after: last.id })).rows.length > 0);
        const nextAfterDocumentId = hasMore && last ? last.id : null;
        const ready = [];
        for (const row of window) {
          const source = { documentId: row.id, versionId: row.head[0].id };
          if (!extractable.has(row.head[0].media_type)) continue;
          active(before.expiry);
          const pageCount = await readyPageCount(source, bounded);
          if (pageCount !== null)
            ready.push({ ...source, ...classification, pageCount });
        }

        // Reauthorize the same heads, retaining the cursor even if any were skipped.
        const current = await snapshot(
          bounded,
          ready.length
            ? { ids: ready.map(({ documentId }) => documentId) }
            : undefined,
        );
        const candidates = ready.filter((source) =>
          matchesVersion(current.rows, source),
        );
        const partial =
          nextAfterDocumentId !== null || candidates.length !== window.length;
        active(current.expiry);
        return {
          scope,
          afterDocumentId: after,
          nextAfterDocumentId,
          partial,
          candidates,
        };
      });
    },
  };
}
