import {
  hasValidReviewState,
  matchesReviewResponse,
  reviewResponseSchema,
  type AgentRunGrant,
  type AgentWireEvent,
  type ReviewRequest,
  type ReviewResponse,
} from "@opencharter/core";
import type { CompanyKeyWrapper } from "@opencharter/signing";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { createVaultSessionRequest } from "../../../vault-auth.ts";
import { claimsSchema } from "../../journal/schema.ts";
import { createVaultAnswerReaders } from "../../readers/vault/index.ts";

type Result = Extract<AgentWireEvent, { type: "final" }>["result"];
type Vault = Extract<Result, { kind: "vault_answer" }>["vault"];
type Citation = Vault["original"][number];
type VersionState = Pick<
  ReviewResponse,
  "hasPdf" | "pageCount" | "proposalCount" | "proposals" | "decisions"
>;

const titlesSchema = z
  .array(
    z.strictObject({
      id: claimsSchema.shape.sub,
      company_id: claimsSchema.shape.sub,
      workspace_scope: z.string().max(32),
      privileged: z.literal(false),
      title: z.string().max(512),
    }),
  )
  .max(8);

export async function verifyHistoryVault(
  env: NodeJS.ProcessEnv,
  grant: AgentRunGrant,
  accessToken: string,
  companyKeys: Pick<CompanyKeyWrapper, "unwrapCompanyKey">,
  vault: Vault,
  signal: AbortSignal,
) {
  const reader = createVaultAnswerReaders(env, grant, accessToken, companyKeys);
  const request = createVaultSessionRequest(env, "agent");
  if (!reader || !request) return false;

  const { companyId, userId, membershipId, membershipUpdatedAt, workspace } =
    grant;
  const scope = {
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    workspace,
  };
  const titles = new Map<string, string>();
  type Page = { target: ReviewRequest; citations: Citation[] };
  const pages = new Map<string, Page>();
  for (const citation of vault.original) {
    const { documentId, versionId, page, title } = citation;
    titles.set(documentId, title);
    const key = `${versionId}:${page}`;
    const group = pages.get(key);
    if (group) group.citations.push(citation);
    else {
      pages.set(key, {
        target: { documentId, versionId, page },
        citations: [citation],
      });
    }
  }
  const targets = [...pages.values()].map(({ target }) => target);
  const query = new URLSearchParams({
    select: "id,company_id,workspace_scope,privileged,title",
    id: `in.(${[...titles.keys()].join(",")})`,
    company_id: `eq.${companyId}`,
    workspace_scope: `eq.${workspace}`,
    privileged: "eq.false",
    limit: String(titles.size + 1),
  });

  async function checkTitles() {
    if (!request) return false;
    const response = await request(
      "/rest/v1/documents",
      accessToken,
      signal,
      query,
    );
    const rows = titlesSchema.safeParse(response.data);
    return (
      response.status === 200 &&
      rows.success &&
      rows.data.length === titles.size &&
      new Set(rows.data.map(({ id }) => id)).size === titles.size &&
      rows.data.every(
        (row) =>
          row.company_id === companyId &&
          row.workspace_scope === workspace &&
          titles.get(row.id) === row.title,
      )
    );
  }

  await reader.checkAccess(scope, targets, signal);
  if (!(await checkTitles())) return false;
  const terms = new Map(vault.reviewed.map((term) => [term.decisionId, term]));
  const versions = new Map<string, VersionState>();

  for (const { target, citations } of pages.values()) {
    const { documentId, versionId, page } = target;
    const receipt = await reader.readPage(scope, target, signal);
    signal.throwIfAborted();
    const review = reviewResponseSchema.parse(receipt.review);
    if (
      !hasValidReviewState(review) ||
      review.status !== "ready" ||
      !review.isCurrent ||
      !matchesReviewResponse(review, target, scope) ||
      citations.some(
        ({ start, end, quote }) => review.pageText.slice(start, end) !== quote,
      )
    ) {
      return false;
    }

    const { hasPdf, pageCount, proposalCount, proposals, decisions } = review;
    const current = { hasPdf, pageCount, proposalCount, proposals, decisions };
    const previous = versions.get(versionId);
    if (previous && !isDeepStrictEqual(previous, current)) return false;
    versions.set(versionId, current);

    for (const decision of decisions) {
      if (decision.action === "dismiss") continue;
      const { field, source } = proposals[decision.proposalIndex];
      if (
        source.page !== page ||
        !citations.some(
          ({ start, end }) => start <= source.start && end >= source.end,
        )
      ) {
        continue;
      }

      const term = terms.get(decision.decisionId);
      if (
        !term ||
        term.documentId !== documentId ||
        term.versionId !== versionId ||
        term.page !== page ||
        term.field !== field ||
        term.start !== source.start ||
        term.end !== source.end ||
        term.quote !== source.quote ||
        term.action !== decision.action ||
        term.reviewedValue !== decision.reviewedValue
      ) {
        return false;
      }
      terms.delete(decision.decisionId);
    }
  }

  if (terms.size !== 0 || !(await checkTitles())) return false;
  await reader.checkAccess(scope, targets, signal);
  signal.throwIfAborted();
  return true;
}
