import type { ClosureReview } from "../../../../components/agent/closure-confirmation.tsx";
import type { EvidenceSelection } from "./evidence-picker.tsx";

export type DisplayedObligation = {
  id: string;
  revision: number;
  title: string;
};

export function buildClosureReview(
  obligation: DisplayedObligation,
  { document, version }: EvidenceSelection,
): ClosureReview | undefined {
  if (!document || !version) return undefined;
  return {
    submission: {
      workspace: "compliance",
      command: {
        task: "compliance_close",
        obligationId: obligation.id,
        obligationRevision: obligation.revision,
        evidence: {
          document_id: document.id,
          document_version_id: version.id,
        },
      },
    },
    obligationLabel: obligation.title,
    evidenceLabel: version.linkLabel,
  };
}
