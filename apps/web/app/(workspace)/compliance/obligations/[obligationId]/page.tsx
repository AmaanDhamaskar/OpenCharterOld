import { PageHeader } from "@opencharter/ui";
import { notFound, redirect } from "next/navigation";
import {
  closureSubmissionStorageKey,
  confirmClosureSelection,
  openClosureSelection,
  withClosureSelection,
} from "../../../../../lib/agent/closure-selection.ts";
import { AgentRunError } from "../../../../../lib/agent/run/index.ts";
import { getComplianceAccess } from "../../../../../lib/compliance/access";
import {
  getObligation,
  getObligationOwnerChoices,
  resolveObligationEvidence,
} from "../../../../../lib/compliance/operations";
import { obligationSelection } from "../../../../../lib/compliance/schemas";
import { CloseObligation } from "../../_obligations/close";
import {
  ObligationDetail,
  ObligationUnavailable,
} from "../../_obligations/detail";
import { ObligationEditor } from "../../_obligations/editor";
import { detailQuery, obligationPath } from "../../_obligations/model";
import { ClosureProposal } from "../../_obligations/proposal.tsx";
import {
  handleReadError,
  ownerLabel,
  readEvidenceDocuments,
  readEvidenceVersions,
} from "../../_obligations/reads";
import { submitObligation } from "../../_obligations/writes";

export default async function ObligationPage({
  params,
  searchParams,
}: PageProps<"/compliance/obligations/[obligationId]">) {
  const selection = obligationSelection.safeParse(await params);
  const query = detailQuery.safeParse(await searchParams);
  if (!selection.success || !query.success) notFound();
  const { mode } = query.data;
  if (mode === "propose") {
    return <ProposeClosure obligationId={selection.data.obligationId} />;
  }

  const access = await getComplianceAccess().catch(handleReadError);
  if (!access) return <ObligationUnavailable />;
  const row = await getObligation(selection.data).catch(handleReadError);
  if (row === undefined) return <ObligationUnavailable />;
  if (!row || row.company_id !== access.companyId) notFound();
  if (mode && row.status !== "open") redirect(obligationPath(row.id));

  const displayed = {
    companyId: row.company_id,
    obligationId: row.id,
    revision: row.revision,
  };
  if (mode === "close") {
    async function close(form: FormData) {
      "use server";
      return submitObligation(displayed, form, "close");
    }

    async function loadDocuments(after?: string) {
      "use server";
      return readEvidenceDocuments(displayed.companyId, after).catch(
        () => null,
      );
    }

    async function loadVersions(documentId: string, before?: string) {
      "use server";
      return readEvidenceVersions(
        displayed.companyId,
        documentId,
        before,
      ).catch(() => null);
    }

    return (
      <div className="grid min-w-0 gap-4">
        <PageHeader title="Complete obligation" />
        <CloseObligation
          key={row.id}
          id={row.id}
          title={row.title}
          closeAction={close}
          loadDocuments={loadDocuments}
          loadVersions={loadVersions}
        />
      </div>
    );
  }

  if (mode === "edit") {
    const owners =
      await getObligationOwnerChoices(displayed).catch(handleReadError);
    if (!owners) return <ObligationUnavailable />;

    async function save(form: FormData) {
      "use server";
      return submitObligation(displayed, form, "save");
    }

    const {
      id,
      title,
      kind,
      cadence,
      due_on,
      owner_id,
      rule_reference,
      source_citation,
      last_reviewed_on,
    } = row;
    return (
      <div className="grid min-w-0 gap-4">
        <PageHeader title="Edit obligation" />
        <ObligationEditor
          key={id}
          row={{
            id,
            title,
            kind,
            cadence,
            due_on,
            owner_id,
            rule_reference,
            source_citation,
            last_reviewed_on,
          }}
          owners={owners}
          saveAction={save}
        />
      </div>
    );
  }

  const [owners, evidence] = await Promise.all([
    access.role === "admin"
      ? getObligationOwnerChoices({ companyId: access.companyId }).catch(
          handleReadError,
        )
      : [],
    row.status === "completed"
      ? resolveObligationEvidence(selection.data).catch(handleReadError)
      : null,
  ]);
  return (
    <ObligationDetail
      row={row}
      owner={ownerLabel(access, row.owner_id, owners ?? [])}
      evidence={evidence}
    />
  );
}

async function ProposeClosure({ obligationId }: { obligationId: string }) {
  const opened = await openClosureSelection(obligationId).catch(
    (error: unknown) => {
      if (error instanceof AgentRunError && error.code === "unauthenticated")
        redirect("/sign-in");
      return undefined;
    },
  );
  if (opened === undefined) return <ObligationUnavailable />;
  if (!opened) notFound();
  const { authority, id, title, revision, companyId } = opened;
  if (opened.status !== "open") redirect(obligationPath(id));

  const displayed = { companyId, obligationId: id, revision };
  const obligation = { id, title, revision };

  async function loadDocuments(after?: string) {
    "use server";
    return withClosureSelection(
      displayed,
      authority,
      ({ controls }) =>
        readEvidenceDocuments(displayed.companyId, after, controls),
    ).catch(() => null);
  }

  async function loadVersions(documentId: string, before?: string) {
    "use server";
    return withClosureSelection(
      displayed,
      authority,
      ({ controls }) =>
        readEvidenceVersions(
          displayed.companyId,
          documentId,
          before,
          controls,
        ),
    ).catch(() => null);
  }

  async function confirmSelection(documentId: string, versionId: string) {
    "use server";
    return confirmClosureSelection(
      displayed,
      authority,
      documentId,
      versionId,
    ).catch(() => null);
  }

  return (
    <div className="grid min-w-0 gap-4">
      <PageHeader title="Propose closure" />
      <ClosureProposal
        key={`${id}:${revision}`}
        obligation={obligation}
        storageKey={closureSubmissionStorageKey(authority, id)}
        loadDocuments={loadDocuments}
        loadVersions={loadVersions}
        confirmSelection={confirmSelection}
      />
    </div>
  );
}
