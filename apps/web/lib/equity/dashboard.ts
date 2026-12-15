import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import {
  buildCapTable,
  checkLedger,
  decodeProposalJsonBytes,
} from "@opencharter/equity/server";
import { z } from "zod";
import { getSessionUser } from "../auth/session";
import {
  EquityLedgerReadError,
  readBoundEquityLedger,
  readBoundEquityLedgerWithEvidence,
} from "./ledger-read";

const dashboardQuery = z.strictObject({
  asOf: z.iso
    .date()
    .refine((date) => !date.startsWith("0000-"))
    .optional(),
});

export function equityDashboardDate(query: unknown, now = new Date()) {
  const parsed = dashboardQuery.safeParse(query);
  return {
    asOf: parsed.data?.asOf ?? now.toISOString().slice(0, 10),
    invalid: !parsed.success,
  };
}

async function ledgerInput(companyId: string) {
  const user = await getSessionUser();
  if (user?.is_anonymous !== false)
    throw new EquityLedgerReadError("unauthenticated");
  return { mode: "initial", companyId, userId: user.id } as const;
}

type DashboardSnapshot = Awaited<
  ReturnType<typeof readBoundEquityLedgerWithEvidence>
>["snapshot"];

function transactionEvidence(snapshot: DashboardSnapshot, asOf: string) {
  const posted = new Map(
    snapshot.postedEvidence.map((entry) => [entry.transaction_row_id, entry]),
  );
  return snapshot.objects.flatMap(({ id, payload }) => {
    const entry = posted.get(id);
    const date = payload.date;
    return entry && typeof date === "string" && date <= asOf
      ? [{ ...entry, date }]
      : [];
  });
}

export async function readEquityDashboard(companyId: string, asOf: string) {
  try {
    const { snapshot, selection } = await readBoundEquityLedgerWithEvidence(
      await ledgerInput(companyId),
      decodeProposalJsonBytes,
    );
    const permissions = getEquityPermissions({
      role: selection.role,
      workspace_scopes: selection.workspaceScopes,
    });
    if (!permissions.canReadLedger) return { status: "unavailable" } as const;
    const access = {
      canReview: permissions.canApproveLedgerChange,
      revision: selection.revision,
    };
    if (snapshot.objects.length === 0 && snapshot.postedEvidence.length === 0)
      return { status: "empty", ...access } as const;

    // The checks verify the evidence join against the entire revision, including
    // transactions beyond the requested date, before the view releases any rows.
    const checks = checkLedger(snapshot, asOf);
    const table = buildCapTable(
      snapshot.objects.map(({ payload }) => payload),
      asOf,
      "include-available-reserves",
    );
    if (!checks.ok || !table.ok) return { status: "unavailable" } as const;
    return {
      status: "ready",
      ...access,
      table: table.value,
      checks: checks.value,
      evidence: transactionEvidence(snapshot, asOf),
    } as const;
  } catch (error) {
    if (!(error instanceof EquityLedgerReadError)) throw error;
    return { status: "unavailable" } as const;
  }
}

export async function readCompanyAuthorizations(
  companyId: string,
  asOf: string,
) {
  try {
    const input = await ledgerInput(companyId);
    const { snapshot } = await readBoundEquityLedger(input);
    if (snapshot.objects.length === 0) return [];
    const table = buildCapTable(
      snapshot.objects.map(({ payload }) => payload),
      asOf,
      "include-available-reserves",
    );
    return table.ok ? table.value.stockClasses : null;
  } catch (error) {
    if (!(error instanceof EquityLedgerReadError)) throw error;
    if (error.code === "forbidden" || error.code === "unauthenticated")
      return undefined;
    return null;
  }
}
