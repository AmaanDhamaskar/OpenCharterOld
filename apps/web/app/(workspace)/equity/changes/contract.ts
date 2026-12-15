import type { prepareNativeLifecycle } from "../../../../lib/equity/lifecycle-builders";
import type {
  StockChoice,
  StockChoices,
} from "../../../../lib/equity/successor-fields/contract";
import type { EvidencePage, SubmissionOutcome } from "../issuance/contract";

export type {
  EvidencePage,
  RecoveryAction,
  SubmissionOutcome,
} from "../issuance/contract";

export const changeLabels = {
  exercise: "Exercise",
  transfer: "Transfer",
  cancellation: "Cancellation",
  repurchase: "Repurchase",
  conversion: "Conversion",
  start: "Vesting start",
  acceleration: "Vesting acceleration",
  reserve: "Plan reserve adjustment",
} as const;

export type ChangeKind = keyof typeof changeLabels;

export const maxSuccessorEvidence = 17;

export type Source = StockChoice & {
  objectId: string;
  date: string;
  operations: Partial<Record<ChangeKind, string>>;
  triggers: StockChoice[];
  conditions: StockChoice[];
};

export type ChangeChoices = {
  sources: Source[];
  stock: StockChoices;
};

export function eventFields(kind: ChangeKind, source: Source | undefined) {
  const type = source?.operations[kind];
  const warrantExercise = type === "TX_WARRANT_EXERCISE";
  const convertibleConversion = type === "TX_CONVERTIBLE_CONVERSION";
  const principal =
    type === "TX_CONVERTIBLE_TRANSFER" ||
    type === "TX_CONVERTIBLE_CANCELLATION";
  const results =
    kind === "exercise" || kind === "transfer" || kind === "conversion";
  const balance =
    kind === "transfer" ||
    kind === "cancellation" ||
    kind === "repurchase" ||
    type === "TX_STOCK_CONVERSION";
  const stockBalance = balance && type?.startsWith("TX_STOCK_") === true;
  return {
    results,
    balance,
    stockBalance,
    requiresAdvanced: balance && !stockBalance,
    capitalization: convertibleConversion,
    trigger: warrantExercise || convertibleConversion,
    quantity:
      !warrantExercise &&
      !convertibleConversion &&
      !principal &&
      kind !== "start" &&
      kind !== "reserve",
    principal,
    reason:
      kind === "acceleration" ||
      kind === "cancellation" ||
      convertibleConversion,
    consideration:
      kind === "exercise" || kind === "transfer" || kind === "repurchase",
  };
}

type Prepared = Extract<
  ReturnType<typeof prepareNativeLifecycle>,
  { ok: true }
>["preview"];

export type ChangePreview =
  | { message: string }
  | {
      source: string;
      priorObjectId: string;
      company: string;
      revision: string;
      asOf: string;
      transactionIds: Prepared["transactionIds"];
      evidence: Prepared["evidence"];
      effects: Prepared["effects"];
      findings: Prepared["checks"]["findings"];
      submissionId: string;
      confirmAction: () => Promise<SubmissionOutcome>;
    };

export type EvidenceAction = (page: number) => Promise<EvidencePage | null>;
