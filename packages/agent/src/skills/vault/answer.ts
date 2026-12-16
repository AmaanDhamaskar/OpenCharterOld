import {
  deriveAgentRunGrant,
  hasValidReviewState,
  matchesReviewResponse,
  matchesVaultSearchResponse,
  parseAgentToolCall,
  reviewRequestSchema,
  reviewResponseSchema,
  vaultSearchLimits,
  vaultSearchResponseSchema,
  workspaceScopeSchema,
  type AgentRunGrant,
  type ReviewRequest,
  type ReviewResponse,
} from "@opencharter/core";
import { z } from "zod";

const maxHits = 8;
const searchBudget = Object.freeze({
  documents: vaultSearchLimits.documents,
  hits: maxHits,
});
const scopeSchema = z.strictObject({
  companyId: z.guid(),
  userId: z.guid(),
  membershipId: z.guid(),
  membershipUpdatedAt: z.string().max(27),
  workspace: workspaceScopeSchema,
});
const sourceBinding = {
  workspace: workspaceScopeSchema,
  privileged: z.literal(false),
  sealed: z.literal(false),
};
const accessReceipt = z.strictObject({
  scope: scopeSchema,
  authority: z.unknown(),
  sources: z
    .custom<unknown[]>(
      (items) => Array.isArray(items) && items.length <= maxHits,
    )
    .pipe(
      z.array(
        reviewRequestSchema.extend({
          ...sourceBinding,
          current: z.literal(true),
          status: z.literal("ready"),
        }),
      ),
    ),
});
const searchReceipt = z.strictObject({
  scope: scopeSchema,
  query: z.string().max(vaultSearchLimits.queryUnits),
  partial: z.boolean(),
  window: z
    .custom<z.input<typeof vaultSearchResponseSchema>>(
      (value) =>
        value !== null &&
        typeof value === "object" &&
        "results" in value &&
        Array.isArray(value.results) &&
        value.results.length <= maxHits,
    )
    .pipe(vaultSearchResponseSchema),
});
const pageReceipt = z.strictObject({
  scope: scopeSchema,
  ...sourceBinding,
  review: reviewResponseSchema,
});

type Scope = Readonly<z.infer<typeof scopeSchema>>;
type Page = Readonly<ReviewRequest>;
type ReadyReview = Extract<ReviewResponse, { status: "ready" }>;

/** Inject trusted, audited vault adapters. Scope every read before opening text. */
export type VaultAnswerReaders = Readonly<{
  checkAccess: (
    scope: Scope,
    sources: readonly Page[],
    signal: AbortSignal,
  ) => Promise<unknown>;
  search: (
    scope: Scope,
    query: string,
    budget: typeof searchBudget,
    signal: AbortSignal,
  ) => Promise<unknown>;
  readPage: (scope: Scope, page: Page, signal: AbortSignal) => Promise<unknown>;
}>;

function matchesScope(scope: Scope, receipt: Scope): boolean {
  return (
    receipt.companyId === scope.companyId &&
    receipt.userId === scope.userId &&
    receipt.membershipId === scope.membershipId &&
    receipt.membershipUpdatedAt === scope.membershipUpdatedAt &&
    receipt.workspace === scope.workspace
  );
}

function matchesPage(a: Page, b: Page): boolean {
  return (
    a.documentId === b.documentId &&
    a.versionId === b.versionId &&
    a.page === b.page
  );
}

async function checkAccess(
  readers: VaultAnswerReaders,
  grant: AgentRunGrant,
  scope: Scope,
  query: string,
  pages: readonly Page[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const result = accessReceipt.safeParse(
    await readers.checkAccess(scope, pages, signal),
  );
  signal.throwIfAborted();
  if (!result.success || !matchesScope(scope, result.data.scope)) return false;

  const current = deriveAgentRunGrant(result.data.authority, {
    ...scope,
    task: grant.task,
    kind: grant.kind,
  });
  return (
    !!current &&
    !!parseAgentToolCall(current, { tool: "read_vault", input: { query } }) &&
    result.data.sources.length === pages.length &&
    result.data.sources.every(
      (source, index) =>
        source.workspace === scope.workspace &&
        matchesPage(source, pages[index]),
    )
  );
}

function citation(page: Page, text: string, start: number, end: number) {
  const quote = text.slice(start, end);
  if (end > text.length || !quote.trim() || /[\uD800-\uDFFF]/u.test(quote)) {
    return undefined;
  }

  // Count all earlier exact matches, including overlapping ones on this page.
  let occurrence = 1;
  for (
    let index = text.indexOf(quote);
    index >= 0 && index < start;
    index = text.indexOf(quote, index + 1)
  ) {
    occurrence++;
  }
  return { ...page, start, end, quote, occurrence };
}

function excerpts(
  search: z.infer<typeof vaultSearchResponseSchema>,
  pages: ReadonlyMap<string, ReadyReview>,
) {
  const original = [];
  const reviewed = [];
  const decisions = new Set<string>();
  for (const hit of search.results) {
    const page = pages.get(pageKey(hit.source));
    if (
      !page ||
      page.pageText.slice(
        hit.snippetStart,
        hit.snippetStart + hit.snippet.length,
      ) !== hit.snippet
    ) {
      return undefined;
    }

    const { documentId, versionId, page: number } = page;
    const target = { documentId, versionId, page: number };
    const { start, end } = hit.source;
    const source = citation(target, page.pageText, start, end);
    if (!source) return undefined;
    original.push({ title: hit.title, ...source });

    for (const decision of page.decisions) {
      if (decision.action === "dismiss" || decisions.has(decision.decisionId)) {
        continue;
      }
      const proposal = page.proposals[decision.proposalIndex];
      if (
        proposal.source.page !== number ||
        proposal.source.start < start ||
        proposal.source.end > end
      ) {
        continue;
      }

      const source = citation(
        target,
        page.pageText,
        proposal.source.start,
        proposal.source.end,
      );
      if (!source || source.quote !== proposal.source.quote) return undefined;
      decisions.add(decision.decisionId);
      reviewed.push({
        title: hit.title,
        ...source,
        field: proposal.field,
        decisionId: decision.decisionId,
        action: decision.action,
        reviewedValue: decision.reviewedValue,
      });
    }
  }
  return { original, reviewed };
}

function pageKey(page: Pick<Page, "versionId" | "page">) {
  return page.versionId + ":" + page.page;
}

const unavailable = () => ({
  status: "incomplete" as const,
  format: "plain_text" as const,
  message: "The document answer could not be verified.",
  original: [],
  reviewed: [],
});

/** Only search text can come from a model call. All displayed evidence comes from readers. */
export async function answerVaultQuestion(
  readers: VaultAnswerReaders,
  grant: AgentRunGrant,
  call: unknown,
  signal = AbortSignal.timeout(25_000),
) {
  const parsed = parseAgentToolCall(grant, call);
  if (parsed?.tool !== "read_vault") return unavailable();
  const { query } = parsed.input;
  const { companyId, userId, membershipId, membershipUpdatedAt, workspace } =
    grant;
  const scope = Object.freeze({
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    workspace,
  });

  try {
    if (!(await checkAccess(readers, grant, scope, query, [], signal))) {
      return unavailable();
    }
    const result = searchReceipt.safeParse(
      await readers.search(scope, query, searchBudget, signal),
    );
    if (!result.success || !matchesScope(scope, result.data.scope)) {
      return unavailable();
    }
    const { window, partial } = result.data;
    const { nextAfterDocumentId } = window;
    if (
      result.data.query !== query ||
      !matchesVaultSearchResponse(window, { query }, scope)
    ) {
      return unavailable();
    }

    const targets = new Map<string, Page>();
    const documentsByVersion = new Map<string, string>();
    const candidates = new Set<string>();
    // The continuation identifies the final candidate, even without a hit.
    if (nextAfterDocumentId !== null) candidates.add(nextAfterDocumentId);
    for (const { source } of window.results) {
      const { documentId, versionId, page } = source;
      candidates.add(documentId);
      const document = documentsByVersion.get(versionId);
      if (document && document !== documentId) return unavailable();
      documentsByVersion.set(versionId, documentId);
      targets.set(
        pageKey(source),
        Object.freeze({ documentId, versionId, page }),
      );
    }

    if (candidates.size > searchBudget.documents) return unavailable();

    const pages = Object.freeze([...targets.values()]);
    if (!(await checkAccess(readers, grant, scope, query, pages, signal))) {
      return unavailable();
    }

    const reviews = new Map<string, ReadyReview>();
    for (const page of pages) {
      signal.throwIfAborted();
      const result = pageReceipt.safeParse(
        await readers.readPage(scope, page, signal),
      );
      if (
        !result.success ||
        !matchesScope(scope, result.data.scope) ||
        result.data.workspace !== scope.workspace
      ) {
        return unavailable();
      }

      const { review } = result.data;
      if (
        !hasValidReviewState(review) ||
        review.status !== "ready" ||
        !review.isCurrent ||
        !matchesReviewResponse(review, page, scope)
      ) {
        return unavailable();
      }
      reviews.set(pageKey(page), review);
    }

    const evidence = excerpts(window, reviews);
    if (!evidence) return unavailable();
    if (
      pages.length &&
      !(await checkAccess(readers, grant, scope, query, pages, signal))
    ) {
      return unavailable();
    }
    signal.throwIfAborted();

    const format = "plain_text" as const;
    if (partial || nextAfterDocumentId !== null) {
      return {
        status: "incomplete" as const,
        message: "The document search was partial.",
        format,
        ...evidence,
      };
    }
    if (!evidence.original.length) {
      return {
        ...unavailable(),
        message: "No matching excerpts were found in the available documents.",
      };
    }
    return {
      status: "grounded" as const,
      message: "Matching document excerpts",
      format,
      ...evidence,
    };
  } catch {
    return unavailable();
  }
}
