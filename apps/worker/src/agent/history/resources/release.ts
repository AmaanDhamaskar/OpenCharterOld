import type { HistoryReleaseResources } from "../access/release.ts";
import type { recoverInteractiveAgentHistory } from "../recovery/index.ts";

type Recovery = Awaited<ReturnType<typeof recoverInteractiveAgentHistory>>;

export function selectHistoryReleaseResources({
  projection,
}: Recovery): HistoryReleaseResources {
  if (!projection) return { kind: "prefix" };

  if (projection.kind === "closure") {
    const { proposal } = projection;
    if (!proposal) return { kind: "prefix" };
    return {
      kind: "closure",
      action_id: proposal.action_id,
      obligation_id: proposal.obligation_id,
      obligation_revision: proposal.obligation_revision,
      evidence_document_id: proposal.evidence_document_id,
      evidence_document_version_id: proposal.evidence_document_version_id,
    };
  }

  const { result, selection, request } = projection;
  const { command } = request;
  const versions = new Map<string, string>();
  if (result && "vault" in result && result.vault) {
    for (const { documentId, versionId } of result.vault.original) {
      const previous = versions.get(documentId);
      if (previous && previous !== versionId) throw new Error();
      versions.set(documentId, versionId);
    }
  }

  return {
    kind: "assistant",
    vault: [...versions].map(([document_id, version_id]) => ({
      document_id,
      version_id,
    })),
    equity_revision:
      command.task === "equity_cap_table" ? command.revision : null,
    obligations:
      selection?.kind === "exact"
        ? {
            kind: "exact",
            obligation_id: selection.obligationId,
            revision: selection.revision,
            status: selection.status,
          }
        : selection && { kind: "list", status: selection.status ?? null },
  };
}
