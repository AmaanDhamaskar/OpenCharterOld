import "server-only";

import { workspaceScopeSchema } from "@opencharter/core";
import { z } from "zod";
import { vaultIdSchema, vaultTimestampSchema } from "../vault/browse-inputs";
import { VaultError } from "../vault/index";
import { getVaultVersion } from "../vault/listing";
import { vaultPath } from "../vault/paths";
import { readVaultTermReview } from "../vault/term-review";
import type { readWorkspaceHistory } from "./index";

const deadlineMs = 10_000;
const selectionSchema = z.strictObject({
  companyId: vaultIdSchema,
  userId: vaultIdSchema,
  workspaceScope: workspaceScopeSchema,
  eventId: vaultIdSchema,
});
const referenceSchema = z.strictObject({
  document_id: vaultIdSchema.optional(),
  document_version_id: vaultIdSchema,
});

type History = Awaited<ReturnType<typeof readWorkspaceHistory>>;
type HistoryEvent = History["timeline"][number];
type Context = Omit<z.output<typeof selectionSchema>, "eventId">;
type Reference = z.output<typeof referenceSchema>;
type Citation = { page: number; start: number; end: number };
type SourceLink = { versionId: string; href: string; citation?: Citation };

function eventReferences({ payload }: HistoryEvent) {
  const references: (Reference | null)[] = [payload.source];
  if (payload.record_type === "company_profile") {
    for (const state of [payload.before, payload.after]) {
      if (!state) continue;
      for (const versionId of [
        state.charter_document_version_id,
        state.bylaws_document_version_id,
      ]) {
        if (versionId !== null)
          references.push({ document_version_id: versionId });
      }
    }
  }
  if (payload.record_type === "document") {
    for (const state of [payload.before, payload.after]) {
      if (!state) continue;
      const { document_id, document_version_id } = state.latest_version;
      references.push({ document_id, document_version_id });
    }
  }

  const parents = new Map<string, string | undefined>();
  const ambiguous = new Set<string>();
  for (const reference of references) {
    if (reference === null) continue;
    const { document_id, document_version_id } =
      referenceSchema.parse(reference);
    const known = parents.get(document_version_id);
    if (known && document_id && known !== document_id)
      ambiguous.add(document_version_id);
    parents.set(document_version_id, known ?? document_id);
  }
  return [...parents].filter(([versionId]) => !ambiguous.has(versionId));
}

async function decisionCitation(
  event: Extract<HistoryEvent, { kind: "vault.document.term_decided" }>,
  target: Context & { documentId: string; versionId: string },
  signal: AbortSignal,
): Promise<Citation | null> {
  const { record_id: decisionId, after } = event.payload;
  const result = await readVaultTermReview(target, 1, signal);
  if (!result.ok || result.review.status !== "ready") return null;

  const { decisions, proposals } = result.review;
  const normalizedDecisionId = vaultIdSchema.parse(decisionId);
  const decision = decisions.find(
    (item) => vaultIdSchema.parse(item.decisionId) === normalizedDecisionId,
  );
  const proposal = proposals[after.proposal_index];
  if (
    !decision ||
    !proposal ||
    decision.proposalIndex !== after.proposal_index ||
    vaultIdSchema.parse(decision.actorId) !== event.created_by ||
    decision.action !== after.action ||
    vaultTimestampSchema.parse(decision.createdAt) !==
      vaultTimestampSchema.parse(event.created_at)
  ) {
    return null;
  }
  const { page, start, end } = proposal.source;
  return { page, start, end };
}

/** Resolve one explicit event selection from a server-held, authorized history result. */
export async function resolveWorkspaceHistorySources(
  history: History,
  selection: Omit<z.input<typeof selectionSchema>, "eventId"> & {
    eventId: unknown;
  },
  callerSignal?: AbortSignal,
): Promise<SourceLink[]> {
  const parsed = selectionSchema.safeParse(selection);
  if (!parsed.success) return [];
  const { eventId, ...context } = parsed.data;
  const { companyId, userId, workspaceScope } = context;
  if (
    history.companyId !== companyId ||
    history.workspaceScope !== workspaceScope
  )
    return [];

  const events = history.timeline.filter((event) => event.id === eventId);
  const [event] = events;
  if (
    events.length !== 1 ||
    event.company_id !== companyId ||
    event.workspace_scope !== workspaceScope ||
    (event.privileged && workspaceScope !== "legal")
  ) {
    return [];
  }

  const deadline = new AbortController();
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, deadline.signal])
    : deadline.signal;
  const timer = setTimeout(() => deadline.abort(), deadlineMs);
  const links: SourceLink[] = [];
  try {
    for (const [versionId, documentId] of eventReferences(event)) {
      signal.throwIfAborted();
      let exact: Awaited<ReturnType<typeof getVaultVersion>>;
      try {
        exact = await getVaultVersion(
          {
            expectedCompanyId: companyId,
            workspaceScope,
            documentId,
            versionId,
          },
          { expectedUserId: userId, signal },
        );
      } catch (error) {
        if (
          error instanceof VaultError &&
          (error.code === "forbidden" || error.code === "unauthenticated")
        )
          return [];
        continue;
      }
      if (!exact) continue;
      const { document, version } = exact;
      if (
        document.company_id !== companyId ||
        document.workspace_scope !== workspaceScope ||
        document.privileged !== event.privileged ||
        (documentId !== undefined && document.id !== documentId) ||
        version.company_id !== companyId ||
        version.document_id !== document.id ||
        version.id !== versionId
      ) {
        continue;
      }
      const target = { ...context, documentId: document.id, versionId };
      const href = vaultPath(workspaceScope, target);
      if (event.kind === "vault.document.term_decided") {
        signal.throwIfAborted();
        const citation = await decisionCitation(event, target, signal);
        if (citation) links.push({ versionId, href, citation });
      } else {
        links.push({ versionId, href });
      }
    }
    return signal.aborted ? [] : links;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
