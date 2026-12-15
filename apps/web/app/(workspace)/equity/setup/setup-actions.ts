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
  type ProfileLookup,
  type SetupKind,
} from "./setup-input";

type Ledger = Awaited<ReturnType<typeof readBoundEquityLedger>>;
type Selection = Ledger["selection"];

export type SetupOutcome =
  | { status: "proposed"; requestId: string }
  | { status: "uncertain"; submissionId: string }
  | { status: "error"; message: string };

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

export type SetupPreview =
  | { message: string }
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

function permissions({ role, workspaceScopes }: Selection) {
  return getEquityPermissions({ role, workspace_scopes: workspaceScopes });
}

async function readProfile(selection: Selection, lookup: ProfileLookup) {
  const view = roleViewSchema.parse({
    role: selection.role,
    workspace_scopes: selection.workspaceScopes,
  });
  if (!getWorkspace(view, "record")) return null;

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
      input = readSetupInput(kind, form, issuerId);
    } catch {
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
      const directory = profile
        ? await readProfile(ledger.selection, profile)
        : null;
      if (profile && !directory) return { message: profileChanged };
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
      return { message: failure(error) };
    }
  }

  return { previewAction, directoryAction };
}
