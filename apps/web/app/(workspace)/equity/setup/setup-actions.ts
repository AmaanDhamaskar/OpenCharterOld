import "server-only";

import {
  getEquityPermissions,
  personSchema,
  roleViewSchema,
} from "@opencharter/core";
import { randomUUID } from "node:crypto";
import { getEquityWorkerSession } from "../../../../lib/auth/session";
import {
  EquityLedgerReadError,
  readBoundEquityLedger,
} from "../../../../lib/equity/ledger-read";
import { recoverEquityProposal } from "../../../../lib/equity/proposal-recovery";
import {
  EquityProposalSubmissionError,
  submitEquityProposal,
} from "../../../../lib/equity/proposal-submission";
import {
  buildEquitySetupProposal,
  EquitySetupError,
} from "../../../../lib/equity/setup-builders";
import {
  directoryQuerySchema,
  readDirectory,
  type DirectoryKind,
} from "../../../../lib/record/directory";
import { getWorkspace } from "../../../../lib/workspace/routes";
import {
  readSetupInput,
  SetupInputError,
  type ProfileLookup,
  type SetupKind,
} from "./setup-input";

type Ledger = Awaited<ReturnType<typeof readBoundEquityLedger>>;
type Selection = Ledger["selection"];

export type SetupOutcome =
  | { status: "proposed"; requestId: string }
  | { status: "uncertain"; submissionId: string; retryFailed?: boolean }
  | { status: "error"; message: string };

export type SetupRecoveryAction = (
  submissionId: string,
) => ReturnType<typeof recoverEquityProposal>;

export type DirectoryPage =
  | { message: string }
  | {
      rows: { id: string; name: string; updatedAt: string }[];
      next?: string;
    };

export type DirectoryAction = (
  kind: DirectoryKind,
  after?: string,
) => Promise<DirectoryPage>;

export type SetupIssue = { message: string; field?: string };

export type SetupPreview =
  | SetupIssue
  | {
      source: string;
      revision: string;
      directoryName?: string;
      submissionId: string;
      confirmAction: () => Promise<SetupOutcome>;
    };

const profileProjection = personSchema.pick({
  id: true,
  company_id: true,
  name: true,
  updated_at: true,
});
const changed =
  "The ledger or your Equity access changed. Reload setup to review current records.";
const unavailable = "Equity setup is unavailable. Reload setup and try again.";
const profileChanged =
  "The profile changed or is unavailable. Check its current name in the company directory.";
const recordAccess = "Record access is required to use a directory profile.";

function permissions({ role, workspaceScopes }: Selection) {
  return getEquityPermissions({ role, workspace_scopes: workspaceScopes });
}

function hasRecordAccess({ role, workspaceScopes }: Selection) {
  const view = roleViewSchema.parse({
    role,
    workspace_scopes: workspaceScopes,
  });
  return Boolean(getWorkspace(view, "record"));
}

async function readProfile(selection: Selection, lookup: ProfileLookup) {
  if (!hasRecordAccess(selection)) return null;

  const signal = AbortSignal.timeout(10_000);
  const session = await getEquityWorkerSession(signal, () =>
    signal.throwIfAborted(),
  );
  if (
    session.status !== "authorized" ||
    session.companyId !== selection.companyId ||
    session.verified.user.id !== selection.userId
  ) {
    return null;
  }

  const { data, error } = await session.verified.client
    .from(lookup.kind === "person" ? "people" : "organizations")
    .select("id, company_id, name, updated_at")
    .setHeader("Authorization", session.bearer)
    .setHeader("Prefer", "timezone=UTC")
    .eq("company_id", selection.companyId)
    .eq("id", lookup.id)
    .maybeSingle();
  const row = profileProjection.safeParse(data);
  return !error &&
    row.success &&
    row.data.company_id === selection.companyId &&
    row.data.id === lookup.id &&
    row.data.updated_at === lookup.updatedAt
    ? row.data
    : null;
}

function failure(error: unknown) {
  if (error instanceof EquitySetupError) return error.message;
  if (
    (error instanceof EquityLedgerReadError ||
      error instanceof EquityProposalSubmissionError) &&
    ["changed", "forbidden", "unauthenticated"].includes(error.code)
  ) {
    return changed;
  }
  return unavailable;
}

export function prepareSetup(
  { snapshot, selection }: Ledger,
  kinds: readonly SetupKind[],
) {
  const issuerId = snapshot.objects.find(
    (row) => row.object_type === "ISSUER",
  )?.ocf_id;
  // Form values use stable row UUIDs. References use the exact posted OCF IDs.
  const postedClasses = new Map(
    snapshot.objects
      .filter((row) => row.object_type === "STOCK_CLASS")
      .map(({ id, ocf_id }) => [id, ocf_id] as const),
  );

  async function directoryAction(
    kind: DirectoryKind,
    after?: string,
  ): Promise<DirectoryPage> {
    "use server";

    const input = directoryQuerySchema.safeParse({ kind, after });
    if (!input.success) return { message: profileChanged };
    try {
      const ledger = await readBoundEquityLedger({
        mode: "continuation",
        selection,
      });
      if (!permissions(ledger.selection).canProposeLedgerChange)
        return { message: changed };

      if (!hasRecordAccess(ledger.selection)) return { message: recordAccess };

      const result = await readDirectory(input.data);
      if (result.status !== "ready" || result.companyId !== selection.companyId)
        return { message: profileChanged };

      return {
        rows: result.rows.map(({ id, name, updated_at }) => ({
          id,
          name,
          updatedAt: updated_at,
        })),
        next: result.next,
      };
    } catch (error) {
      return { message: failure(error) };
    }
  }

  async function previewAction(
    kind: SetupKind,
    form: FormData,
  ): Promise<SetupPreview> {
    "use server";

    if (!kinds.includes(kind) || !(form instanceof FormData))
      return { message: "Choose an available setup record." };

    let input: ReturnType<typeof readSetupInput>;
    try {
      input = readSetupInput(kind, form, issuerId, postedClasses);
    } catch (error) {
      if (error instanceof SetupInputError)
        return {
          field: error.field === "profileVersion" ? "profileId" : error.field,
          message: error.message,
        };
      return { message: "Check the required fields and supported terms." };
    }

    try {
      const ledger = await readBoundEquityLedger({
        mode: "continuation",
        selection,
      });
      if (!permissions(ledger.selection).canProposeLedgerChange)
        return { message: changed };
      const { record, profile } = input;
      if (profile && !hasRecordAccess(ledger.selection))
        return { field: "source", message: recordAccess };
      const directory = profile
        ? await readProfile(ledger.selection, profile)
        : null;
      if (profile && !directory)
        return { field: "profileId", message: profileChanged };
      if (record.object_type === "STAKEHOLDER" && directory)
        record.name.legal_name = directory.name;
      const source = buildEquitySetupProposal(ledger, [record]);
      const submissionId = randomUUID();

      async function confirmAction(): Promise<SetupOutcome> {
        "use server";

        try {
          if (profile && directory) {
            const current = await readProfile(selection, profile);
            if (
              current?.id !== directory.id ||
              current.updated_at !== directory.updated_at ||
              current.name !== directory.name
            ) {
              return { status: "error", message: profileChanged };
            }
          }
          const result = await submitEquityProposal({
            ...source,
            selection,
            submissionId,
            evidence: [],
          });
          return { status: "proposed", requestId: result.receipt.request_id };
        } catch (error) {
          if (
            error instanceof EquityProposalSubmissionError &&
            error.code === "uncertain"
          ) {
            return { status: "uncertain", submissionId };
          }
          return { status: "error", message: failure(error) };
        }
      }

      return {
        source: new TextDecoder().decode(source.bytes),
        revision: selection.revision,
        directoryName: directory?.name,
        submissionId,
        confirmAction,
      };
    } catch (error) {
      if (
        error instanceof EquitySetupError &&
        error.code === "invalid_date_order"
      )
        return {
          field: "date",
          message:
            "Use a date on or after issuer formation and any recorded class board approval.",
        };
      if (
        error instanceof EquitySetupError &&
        error.code === "conflicting_input"
      ) {
        if (kind === "stock-vesting")
          return {
            field: "period",
            message:
              "Shorten the installment interval or reduce the number of installments.",
          };
        if (kind === "option-vesting")
          return {
            field: form.has("cliffLength") ? "cliffLength" : "period",
            message:
              "Shorten the schedule or adjust the cliff to leave time for any remaining installments.",
          };
      }
      return { message: failure(error) };
    }
  }

  async function recoveryAction(submissionId: string) {
    "use server";

    return recoverEquityProposal({
      company_id: selection.companyId,
      actor_id: selection.userId,
      membership_id: selection.membershipId,
      membership_updated_at: selection.membershipUpdatedAt,
      submission_id: submissionId,
      intent: "post_native",
    });
  }

  return { previewAction, directoryAction, recoveryAction };
}
