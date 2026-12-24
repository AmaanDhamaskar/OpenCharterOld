import type { AssistantBrowserEvent } from "../../../lib/agent/stream/browser";

export type AssistantResult = Extract<
  AssistantBrowserEvent,
  { type: "final" }
>["result"];

export type LedgerResult = Extract<
  AssistantResult,
  { kind: "ledger_answer" }
>["ledger"];

export type VaultResult = Extract<
  AssistantResult,
  { kind: "vault_answer" }
>["vault"];

export type FinancingProposal = Extract<
  AssistantResult,
  { kind: "financing_draft" }
>["proposal"];

type LedgerLine = LedgerResult["evidence"]["lines"][number];

type DocumentVersion = {
  documentId: string;
  versionId: string;
};

export type AssistantCitationLocator = Readonly<
  | (DocumentVersion & { kind: "document_version" })
  | (DocumentVersion & {
      kind: "document_span";
      page: number;
      start: number;
      end: number;
    })
  | {
      kind: "ledger_line";
      revision: LedgerResult["evidence"]["revision"];
      asOf: LedgerResult["evidence"]["asOf"];
      rowId: LedgerLine["rowId"];
      ocfId: LedgerLine["ocfId"];
      postedRevision: LedgerLine["postedRevision"];
      position: LedgerLine["position"];
    }
  | { kind: "obligation"; obligationId: string; revision: number }
>;

export type OpenCitation = (locator: AssistantCitationLocator) => void;
