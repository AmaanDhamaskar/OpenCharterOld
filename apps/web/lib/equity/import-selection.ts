import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { createHash } from "node:crypto";
import { getEquityLedgerSession } from "../auth/session";
import { EquityLedgerReadError, readBoundEquityLedger } from "./ledger-read";

export async function readImportSelection(signal: AbortSignal) {
  const session = await getEquityLedgerSession(signal, () =>
    signal.throwIfAborted(),
  );
  if (session.status !== "authorized")
    throw new EquityLedgerReadError(session.status);

  const { companyId, userId } = session;
  const { selection } = await readBoundEquityLedger(
    { mode: "initial", companyId, userId },
    signal,
  );
  const { membershipId, membershipUpdatedAt, role, workspaceScopes, revision } =
    selection;
  const permissions = getEquityPermissions({
    role,
    workspace_scopes: workspaceScopes,
  });
  if (!permissions.canProposeLedgerChange)
    throw new EquityLedgerReadError("forbidden");

  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        "opencharter.equity.import.v1",
        companyId,
        userId,
        membershipId,
        membershipUpdatedAt,
        role,
        workspaceScopes,
        revision,
      ]),
    )
    .digest("hex");

  return { selection, digest, canReview: permissions.canApproveLedgerChange };
}
