import "server-only";

import {
  encodeAgentFrame,
  matchesAgentBinding,
  type AgentWireRequest,
} from "@opencharter/core";
import { vaultPath } from "../../vault/paths.ts";
import { matchesCurrentVaultTermReviewVersion } from "../../vault/term-review.ts";
import { readAgentObligation } from "../evidence/compliance.ts";
import type { Result, Run } from "../evidence/contracts.ts";
import { readSelectedLedger } from "../evidence/ledger.ts";
import {
  readAgentVaultReview,
  readSelectedVersion,
} from "../evidence/vault.ts";
import {
  AgentRunError,
  openAgentRunSession,
  readAgentRunGrant,
  readReleasedAgentRun,
  validateAgentRunRequest,
  withAgentRunDeadline,
} from "../run/index.ts";
import type { RunActivity } from "../run/transport.ts";
import {
  citedDocumentSpan,
  citedLedgerLine,
  citesObligation,
} from "./locator.ts";
import { citationLocator } from "./protocol.ts";
import type { AssistantSource } from "./types.ts";

type ReleasedResult = Readonly<{
  request: AgentWireRequest;
  result: Result;
  bearer: string;
}>;

async function checkAuthority(
  { request: { binding }, bearer }: ReleasedResult,
  activity: RunActivity,
  expectedCreatedAt?: string,
) {
  const { run } = binding;
  if (run.kind !== "interactive") throw new AgentRunError("forbidden");
  const session = await openAgentRunSession(activity);
  if (
    session.companyId !== run.companyId ||
    session.userId !== run.userId ||
    session.bearer !== bearer
  )
    throw new AgentRunError("forbidden");
  const grant = await readAgentRunGrant(
    session,
    run.workspace,
    run.task,
    activity,
  );
  if (!matchesAgentBinding(binding, { ...binding, run: grant }))
    throw new AgentRunError("forbidden");
  return readReleasedAgentRun(
    session,
    run,
    binding.runId,
    activity,
    expectedCreatedAt,
  );
}

async function readVersion(
  run: Run,
  target: { documentId: string; versionId: string },
  bearer: string,
  signal: AbortSignal,
) {
  const selected = await readSelectedVersion(run, target, bearer, signal);
  if (
    !selected ||
    selected.document.id !== target.documentId ||
    selected.document.company_id !== run.companyId ||
    selected.document.workspace_scope !== run.workspace ||
    selected.document.privileged ||
    selected.version.id !== target.versionId ||
    selected.version.company_id !== run.companyId ||
    selected.version.document_id !== target.documentId
  )
    return null;
  return selected;
}

async function resolve(
  { request, result, bearer }: ReleasedResult,
  locator: ReturnType<typeof citationLocator.parse>,
  signal: AbortSignal,
): Promise<AssistantSource | null> {
  const {
    binding: { run },
    command,
  } = request;
  if (run.kind !== "interactive") return null;

  switch (locator.kind) {
    case "ledger_line": {
      const cited = citedLedgerLine(result, locator);
      if (
        !cited ||
        command.task !== "equity_cap_table" ||
        command.revision !== locator.revision ||
        command.asOf !== locator.asOf
      )
        return null;

      const { snapshot } = await readSelectedLedger(
        run,
        command,
        bearer,
        signal,
      );
      if (
        snapshot.revision !== locator.revision ||
        snapshot.companyId !== run.companyId
      )
        return null;
      const row = snapshot.objects.find(({ id }) => id === locator.rowId);
      if (
        !row ||
        row.company_id !== run.companyId ||
        row.ocf_id !== locator.ocfId ||
        row.object_type !== cited.objectType ||
        row.ledger_revision !== locator.postedRevision ||
        row.position !== locator.position
      )
        return null;

      return {
        ...locator,
        objectType: row.object_type,
        payload: JSON.stringify(row.payload, null, 2),
      };
    }
    case "obligation": {
      if (run.workspace !== "compliance" || !citesObligation(result, locator))
        return null;
      const { companyId, userId } = run;
      const row = await readAgentObligation(
        { obligationId: locator.obligationId },
        { companyId, userId, bearer, signal },
      );
      if (
        !row ||
        row.company_id !== companyId ||
        row.id !== locator.obligationId ||
        row.revision !== locator.revision ||
        (result.kind === "pending_action" && row.status !== "open")
      )
        return null;
      return {
        ...locator,
        title: row.title,
        dueOn: row.due_on,
        status: row.status,
        ruleReference: row.rule_reference,
      };
    }
    case "document_version": {
      if (
        run.workspace !== "compliance" ||
        result.kind !== "pending_action" ||
        locator.documentId !== result.evidence.document_id ||
        locator.versionId !== result.evidence.document_version_id
      )
        return null;
      const selected = await readVersion(run, locator, bearer, signal);
      if (!selected) return null;
      return {
        ...locator,
        title: selected.document.title,
        versionNumber: selected.version.version_number,
        href: vaultPath(run.workspace, {
          documentId: selected.document.id,
          versionId: selected.version.id,
        }),
      };
    }
    case "document_span": {
      const source = citedDocumentSpan(result, locator);
      if (!source) return null;
      const { documentId, versionId, page, start, end } = locator;
      const opened = await readAgentVaultReview(
        {
          companyId: run.companyId,
          userId: run.userId,
          workspaceScope: run.workspace,
          documentId,
          versionId,
        },
        page,
        signal,
        { expectedBearer: bearer, title: source.title },
      );
      if (
        !opened.ok ||
        opened.review.status !== "ready" ||
        !opened.review.isCurrent ||
        opened.review.companyId !== run.companyId ||
        opened.review.userId !== run.userId ||
        opened.review.documentId !== documentId ||
        opened.review.versionId !== versionId ||
        opened.review.page !== page ||
        end > opened.review.pageText.length
      )
        return null;
      const quote = opened.review.pageText.slice(start, end);
      if (quote !== source.quote) return null;
      const selected = await readVersion(run, locator, bearer, signal);
      if (!selected || !matchesCurrentVaultTermReviewVersion(selected, source))
        return null;

      return {
        ...locator,
        quote,
        title: selected.document.title,
        versionNumber: selected.version.version_number,
      };
    }
  }
}

/** Use the original server-side result released after T115 and T82 checks. */
export async function readAssistantSource(
  released: ReleasedResult,
  submitted: unknown,
  cancellation: AbortSignal,
): Promise<AssistantSource | null> {
  try {
    return await withAgentRunDeadline(cancellation, async (activity) => {
      const locator = citationLocator.safeParse(submitted);
      if (!locator.success) return null;

      const request = validateAgentRunRequest(released.request);
      const result = structuredClone(released.result);
      if (!encodeAgentFrame(request, 0, { type: "final", result })) return null;
      const context = { request, result, bearer: released.bearer };
      const createdAt = await checkAuthority(context, activity);
      const source = await resolve(context, locator.data, activity.signal);
      if (!source) return null;
      await checkAuthority(context, activity, createdAt);
      return source;
    });
  } catch {
    return null;
  }
}
