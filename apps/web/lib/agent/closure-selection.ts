import "server-only";

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  getObligation,
  type ObligationTarget,
} from "../compliance/operations.ts";
import {
  closureAuthority,
  rememberClosureConfirmation,
  type ClosureSelectionAuthority,
} from "./closure-confirmation.ts";
import { id } from "./evidence/contracts.ts";
import { readSelectedVersion } from "./evidence/vault.ts";
import {
  AgentRunError,
  openAgentRunSession,
  readAgentRunGrant,
  withAgentRunDeadline,
} from "./run/index.ts";
import {
  createAgentSupabaseTransport,
  type RunActivity,
} from "./run/transport.ts";

async function readScope(activity: RunActivity) {
  const session = await openAgentRunSession(activity);
  const { companyId, userId, bearer } = session;
  const run = await readAgentRunGrant(
    session,
    "compliance",
    "compliance_close",
    activity,
  );
  const transport = createAgentSupabaseTransport(session.url);
  const controls = {
    companyId,
    userId,
    bearer,
    signal: activity.signal,
    requestFetch: transport.requestFetch,
    checkBeforeFetch() {
      activity.check();
      if (session.expiry <= Date.now())
        throw new AgentRunError("unauthenticated");
      transport.checkBeforeFetch();
    },
  };
  // The encrypted server action captures the digest, keeping the bearer here.
  const authority = closureAuthority(run, bearer);
  return { authority, controls };
}

type ClosureScope = Awaited<ReturnType<typeof readScope>>;

async function recheckScope(
  authority: ClosureSelectionAuthority,
  activity: RunActivity,
) {
  const latest = await readScope(activity);
  if (!isDeepStrictEqual(latest.authority, authority))
    throw new AgentRunError("forbidden");
}

export function openClosureSelection(obligationId: string) {
  return withAgentRunDeadline(
    new AbortController().signal,
    async (activity) => {
      const { authority, controls } = await readScope(activity);
      const row = await getObligation({ obligationId }, controls);
      await recheckScope(authority, activity);
      if (!row) return null;
      const { id, title, revision, status, company_id: companyId } = row;
      return { authority, id, title, revision, status, companyId };
    },
  );
}

/** Check the displayed obligation and original authority around each read. */
export function withClosureSelection<T>(
  displayed: ObligationTarget,
  expected: ClosureSelectionAuthority,
  read: (scope: ClosureScope) => Promise<T>,
) {
  return withAgentRunDeadline(
    new AbortController().signal,
    async (activity) => {
      const scope = await readScope(activity);
      const { authority, controls } = scope;
      if (
        controls.companyId !== displayed.companyId ||
        !isDeepStrictEqual(authority, expected)
      ) {
        throw new AgentRunError("forbidden");
      }

      async function checkDisplayedObligation() {
        const row = await getObligation(
          { obligationId: displayed.obligationId },
          controls,
        );
        if (row?.revision !== displayed.revision || row.status !== "open")
          throw new AgentRunError("forbidden");
      }

      await checkDisplayedObligation();
      const result = await read(scope);
      await checkDisplayedObligation();
      await recheckScope(authority, activity);
      return result;
    },
  );
}

const closureEvidenceSchema = z.strictObject({
  document_id: id,
  document_version_id: id,
});

/** Issue the broker a single-use confirmation after the final grant check. */
export async function confirmClosureSelection(
  displayed: ObligationTarget,
  expected: ClosureSelectionAuthority,
  documentId: unknown,
  versionId: unknown,
) {
  const selection = closureEvidenceSchema.safeParse({
    document_id: documentId,
    document_version_id: versionId,
  });
  if (!selection.success) throw new AgentRunError("invalid_request");
  const evidence = selection.data;
  const available = await withClosureSelection(
    displayed,
    expected,
    ({ authority, controls }) =>
      readSelectedVersion(
        authority.run,
        {
          documentId: evidence.document_id,
          versionId: evidence.document_version_id,
        },
        controls.bearer,
        controls.signal,
        controls,
      ),
  );
  if (!available) throw new AgentRunError("forbidden");
  return rememberClosureConfirmation(
    {
      task: "compliance_close",
      obligationId: displayed.obligationId,
      obligationRevision: displayed.revision,
      evidence,
    },
    expected,
  );
}

export function closureSubmissionStorageKey(
  authority: ClosureSelectionAuthority,
  obligationId: string,
) {
  const { companyId, userId } = authority.run;
  const scope = createHash("sha256")
    .update(JSON.stringify([companyId, userId, obligationId]))
    .digest("hex");
  return "opencharter.closure-submission." + scope;
}
