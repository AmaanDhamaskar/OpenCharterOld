import "server-only";

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { ComplianceReadControls } from "../compliance/access.ts";
import type { ObligationTarget } from "../compliance/operations.ts";
import {
  closureAuthority,
  rememberClosureConfirmation,
  type ClosureSelectionAuthority,
} from "./closure-confirmation.ts";
import { readExactObligation } from "./evidence/compliance.ts";
import { id } from "./evidence/contracts.ts";
import { readSelectedVersion } from "./evidence/vault.ts";
import {
  AgentRunError,
  openAgentRunSession,
  readAgentRunGrant,
  withAgentRunDeadline,
} from "./run/index.ts";
import type { RunActivity } from "./run/transport.ts";

async function readScope(activity: RunActivity) {
  const session = await openAgentRunSession(activity);
  const { companyId, userId, bearer } = session;
  const run = await readAgentRunGrant(
    session,
    "compliance",
    "compliance_close",
    activity,
  );
  const controls: ComplianceReadControls = {
    companyId,
    userId,
    bearer,
    signal: activity.signal,
  };
  // The encrypted server action captures the digest, keeping the bearer here.
  const authority = closureAuthority(run, bearer);
  return { authority, controls };
}

type ClosureScope = Awaited<ReturnType<typeof readScope>>;

/** Check the displayed obligation and original authority around each read. */
export function withClosureSelection<T>(
  displayed: ObligationTarget,
  expected: ClosureSelectionAuthority | undefined,
  read: (scope: ClosureScope) => Promise<T>,
) {
  return withAgentRunDeadline(
    new AbortController().signal,
    async (activity) => {
      const scope = await readScope(activity);
      const { authority, controls } = scope;
      if (
        controls.companyId !== displayed.companyId ||
        (expected && !isDeepStrictEqual(authority, expected))
      ) {
        throw new AgentRunError("forbidden");
      }

      await readExactObligation(
        {
          kind: "exact",
          obligationId: displayed.obligationId,
          revision: displayed.revision,
          status: "open",
        },
        controls,
      );
      const result = await read(scope);
      const latest = await readScope(activity);
      if (!isDeepStrictEqual(latest.authority, authority))
        throw new AgentRunError("forbidden");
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
