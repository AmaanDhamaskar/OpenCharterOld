import "server-only";

import { randomUUID } from "node:crypto";
import {
  decideRequestSchema,
  decideResponseSchema,
  hasValidReviewState,
  matchesDecideResponse,
  matchesReviewResponse,
  membershipRoleSchema,
  reviewRequestSchema,
  reviewResponseSchema,
  workspaceScopesSchema,
  workspaceScopeSchema,
  type DecideRequest,
  type ReviewDecision,
  type ReviewResponse,
} from "@opencharter/core";
import { z } from "zod";
import { supabaseConfig } from "../auth/config.ts";
import { getVaultSession } from "../auth/session.ts";
import { vaultIdSchema } from "./browse-inputs.ts";
import { VaultError, vaultJson, type VaultRequestTransport } from "./index.ts";
import { getVaultVersion } from "./listing.ts";

const currentReviewRequestSchema = reviewRequestSchema.extend({
  currentOnly: z.literal(true),
});

const targetSchema = reviewRequestSchema.omit({ page: true }).extend({
  companyId: vaultIdSchema,
  userId: vaultIdSchema,
  workspaceScope: workspaceScopeSchema,
});
const { proposalIndex, correction } = decideRequestSchema.shape;
const submissionSchema = z.discriminatedUnion("action", [
  z.strictObject({ proposalIndex, action: z.literal("confirm") }),
  z.strictObject({ proposalIndex, action: z.literal("dismiss") }),
  z.strictObject({
    proposalIndex,
    action: z.literal("correct"),
    correction: correction.unwrap(),
  }),
]);

export type VaultTermReviewTarget = Readonly<z.input<typeof targetSchema>>;

type FailureCode =
  | "invalid_request"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "unavailable";
type Failure<Code extends string = FailureCode> = { ok: false; code: Code };
type ReviewResult = { ok: true; review: ReviewResponse } | Failure;
type DecisionResult =
  | { ok: true; decisionId: string }
  | Failure<FailureCode | "conflict" | "ambiguous">;
type RecoveryResult = { ok: true; decision: ReviewDecision | null } | Failure;

function failure(error: unknown): Failure {
  if (error instanceof VaultError) {
    switch (error.code) {
      case "invalid_request":
      case "unauthenticated":
      case "forbidden":
      case "not_found":
        return { ok: false, code: error.code };
    }
  }
  return { ok: false, code: "unavailable" };
}

const extractable = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

export function matchesCurrentVaultTermReviewVersion(
  selection: NonNullable<Awaited<ReturnType<typeof getVaultVersion>>>,
  expected: { versionId: string; title: string },
) {
  return (
    selection.document.head.id === expected.versionId &&
    selection.document.title === expected.title &&
    extractable.has(selection.version.media_type)
  );
}

async function selectVisibleVersion(
  target: z.output<typeof targetSchema>,
  signal: AbortSignal,
  {
    expectedBearer,
    checkBeforeFetch,
    requestFetch,
  }: VaultRequestTransport & { expectedBearer?: string } = {},
) {
  const { companyId, userId, workspaceScope, documentId, versionId } = target;
  const controls = {
    expectedCompanyId: companyId,
    expectedUserId: userId,
    expectedBearer,
    checkBeforeFetch,
    requestFetch,
    signal,
  };
  const selected = await getVaultVersion(
    { expectedCompanyId: companyId, workspaceScope, documentId, versionId },
    controls,
  );
  if (!selected || selected.document.privileged)
    throw new VaultError("not_found");
  return { ...selected, controls };
}

const membershipRows = z
  .array(
    z.strictObject({
      company_id: vaultIdSchema,
      user_id: vaultIdSchema,
      role: membershipRoleSchema,
      workspace_scopes: workspaceScopesSchema,
    }),
  )
  .max(1);

async function requireWriteAccess(
  { companyId, userId, workspaceScope }: z.output<typeof targetSchema>,
  callerSignal: AbortSignal,
) {
  const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(10_000)]);
  signal.throwIfAborted();
  const session = await getVaultSession(signal);
  if (session.status !== "authorized") throw new VaultError(session.status);
  if (session.companyId !== companyId || session.userId !== userId) {
    throw new VaultError("forbidden");
  }

  const config = supabaseConfig();
  if (!config) throw new VaultError("unavailable");
  const url = new URL("/rest/v1/memberships", config.url);
  url.search = new URLSearchParams({
    select: "company_id,user_id,role,workspace_scopes",
    company_id: `eq.${session.companyId}`,
    user_id: `eq.${session.userId}`,
    limit: "2",
  }).toString();
  signal.throwIfAborted();
  if (session.expiry <= Date.now()) throw new VaultError("unauthenticated");
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    headers: {
      Accept: "application/json",
      apikey: config.key,
      Authorization: session.bearer,
      "Cache-Control": "no-store",
    },
    signal,
  });
  if (response.status !== 200) {
    void response.body?.cancel().catch(() => {});
    signal.throwIfAborted();
    if (session.expiry <= Date.now() || response.status === 401)
      throw new VaultError("unauthenticated");
    if (response.status === 403) throw new VaultError("forbidden");
    throw new VaultError("unavailable");
  }
  const data: unknown = await response.json();
  signal.throwIfAborted();
  if (session.expiry <= Date.now()) throw new VaultError("unauthenticated");
  const parsed = membershipRows.safeParse(data);
  if (!parsed.success) throw new VaultError("invalid_response");
  const [membership] = parsed.data;
  if (!membership) throw new VaultError("forbidden");
  const { role, workspace_scopes: scopes } = membership;
  if (membership.company_id !== companyId || membership.user_id !== userId)
    throw new VaultError("invalid_response");
  // Match require_vault_write_scope. The worker rechecks this in the write transaction.
  if (
    (role !== "admin" && !scopes.includes(workspaceScope)) ||
    (workspaceScope === "equity" && (role === "counsel" || role === "finance"))
  ) {
    throw new VaultError("forbidden");
  }
}

// Capture the target from the authenticated page or server action context.
export async function readVaultTermReview(
  displayed: VaultTermReviewTarget,
  page: unknown,
  signal = new AbortController().signal,
  current?: VaultRequestTransport & { expectedBearer: string; title: string },
): Promise<ReviewResult> {
  const target = targetSchema.safeParse(displayed);
  if (!target.success) return { ok: false, code: "invalid_request" };
  const { documentId, versionId } = target.data;
  const request = reviewRequestSchema.safeParse({
    documentId,
    versionId,
    page,
  });
  if (!request.success) return { ok: false, code: "invalid_request" };

  try {
    const selection = await selectVisibleVersion(target.data, signal, current);
    if (
      current &&
      !matchesCurrentVaultTermReviewVersion(selection, {
        versionId,
        title: current.title,
      })
    ) {
      return { ok: false, code: "not_found" };
    }
    const review = await vaultJson(
      "review",
      current ? { ...request.data, currentOnly: true } : request.data,
      current ? currentReviewRequestSchema : reviewRequestSchema,
      reviewResponseSchema,
      selection.controls,
    );
    if (
      !hasValidReviewState(review) ||
      !matchesReviewResponse(review, request.data, target.data) ||
      (current && (!review.isCurrent || review.status !== "ready"))
    ) {
      throw new VaultError("invalid_response");
    }
    return { ok: true, review };
  } catch (error) {
    return failure(error);
  }
}

export async function readVaultTermReviewForDisplay(
  displayed: VaultTermReviewTarget,
  page: unknown,
  signal = new AbortController().signal,
) {
  const target = targetSchema.safeParse(displayed);
  if (!target.success) return { ok: false, code: "invalid_request" } as const;
  const result = await readVaultTermReview(target.data, page, signal);
  if (!result.ok) return result;
  // A readable page may belong to a reviewer with no current write authority.
  const canWrite =
    result.review.status === "ready" &&
    result.review.isCurrent &&
    (await requireWriteAccess(target.data, signal).then(
      () => true,
      () => false,
    ));
  return { ...result, canWrite };
}

export async function decideVaultTerm(
  displayed: VaultTermReviewTarget,
  submitted: unknown,
  signal = new AbortController().signal,
): Promise<DecisionResult> {
  const target = targetSchema.safeParse(displayed);
  const submission = submissionSchema.safeParse(submitted);
  if (!target.success || !submission.success)
    return { ok: false, code: "invalid_request" };

  let selection: Awaited<ReturnType<typeof selectVisibleVersion>>;
  const { documentId, versionId } = target.data;
  try {
    selection = await selectVisibleVersion(target.data, signal);
    await requireWriteAccess(target.data, signal);
    if (selection.document.head.id !== versionId)
      return { ok: false, code: "conflict" };
  } catch (error) {
    return failure(error);
  }

  const request: DecideRequest = {
    ...submission.data,
    documentId,
    versionId,
    submissionId: randomUUID(),
  };
  try {
    const receipt = await vaultJson(
      "decide",
      request,
      decideRequestSchema,
      decideResponseSchema,
      selection.controls,
    );
    if (!matchesDecideResponse(receipt, request, target.data))
      return { ok: false, code: "ambiguous" };
    return { ok: true, decisionId: receipt.decisionId };
  } catch (error) {
    if (error instanceof VaultError) {
      if (error.code === "conflict") return { ok: false, code: "conflict" };
      if (
        error.code === "unsupported_operation" ||
        error.code === "unsupported_format"
      )
        return { ok: false, code: "unavailable" };
    }
    const result = failure(error);
    // Timeouts, unreadable acknowledgements and transport failure can follow a commit.
    return result.code === "unavailable"
      ? { ok: false, code: "ambiguous" }
      : result;
  }
}

export async function recoverVaultTermDecision(
  displayed: VaultTermReviewTarget,
  submitted: unknown,
  signal?: AbortSignal,
): Promise<RecoveryResult> {
  const submission = submissionSchema.safeParse(submitted);
  if (!submission.success) return { ok: false, code: "invalid_request" };
  // Every review page contains the version's complete decision list.
  const result = await readVaultTermReview(displayed, 1, signal);
  if (!result.ok) return result;
  const { proposalIndex, action } = submission.data;
  const decision = result.review.decisions.find(
    (recorded) =>
      recorded.proposalIndex === proposalIndex &&
      recorded.actorId === result.review.userId &&
      recorded.action === action &&
      (submission.data.action !== "correct" ||
        recorded.reviewedValue === submission.data.correction),
  );
  return { ok: true, decision: decision ?? null };
}
