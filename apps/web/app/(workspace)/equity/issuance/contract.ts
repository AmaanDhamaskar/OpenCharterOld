import type { EquityEvidenceChoice } from "../../../../lib/equity/evidence-picker-contract";
import type { recoverEquityProposal } from "../../../../lib/equity/proposal-recovery";

export const issuanceLabels = {
  common: "Common stock",
  preferred: "Preferred stock",
  option: "Stock option",
  rsa: "Restricted stock award",
  warrant: "Warrant",
  safe: "SAFE",
  note: "Convertible note",
  financing: "Completed financing",
} as const;

export type IssuanceKind = keyof typeof issuanceLabels;

export const maxExemptions = 32;

export const terminationReasons = {
  VOLUNTARY_OTHER: "Other voluntary termination",
  VOLUNTARY_GOOD_CAUSE: "Voluntary termination for good cause",
  VOLUNTARY_RETIREMENT: "Retirement",
  INVOLUNTARY_OTHER: "Other involuntary termination",
  INVOLUNTARY_DEATH: "Death",
  INVOLUNTARY_DISABILITY: "Disability",
  INVOLUNTARY_WITH_CAUSE: "Involuntary termination with cause",
} as const;

export type Choice = { id: string; value: string; label: string };
export type IssuanceChoices = {
  holders: Choice[];
  classes: (Choice & { classType: string })[];
  plans: (Choice & { classIds: readonly unknown[] })[];
  conditions: Choice[];
  templates: Choice[];
  legends: Choice[];
  priorIssuances: Choice[];
};

export type EvidencePage = {
  items: EquityEvidenceChoice[];
  nextPage: number | null;
};

export type SubmissionOutcome =
  | { status: "proposed"; requestId: string }
  | { status: "uncertain"; submissionId: string; retryFailed?: boolean }
  | { status: "error"; message: string };

export type RecoveryAction = (
  submissionId: string,
) => ReturnType<typeof recoverEquityProposal>;

export type IssuancePreview =
  | { message: string }
  | {
      source: string;
      revision: string;
      evidence: { instrument: string | null; consent: string | null } | null;
      submissionId: string;
      confirmAction: () => Promise<SubmissionOutcome>;
    };

export function availableClasses(kind: IssuanceKind, choices: IssuanceChoices) {
  if (kind === "common")
    return choices.classes.filter(({ classType }) => classType === "COMMON");
  if (kind === "preferred")
    return choices.classes.filter(({ classType }) => classType === "PREFERRED");
  return choices.classes;
}
