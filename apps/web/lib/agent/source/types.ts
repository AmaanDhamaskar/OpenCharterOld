import type { AssistantCitationLocator } from "../../../components/agent/results/result-types";

export type AssistantSource =
  | (Extract<AssistantCitationLocator, { kind: "ledger_line" }> & {
      objectType: string;
      payload: string;
    })
  | (Extract<AssistantCitationLocator, { kind: "document_span" }> & {
      title: string;
      versionNumber: number;
      quote: string;
    })
  | (Extract<AssistantCitationLocator, { kind: "document_version" }> & {
      title: string;
      versionNumber: number;
      href: string;
    })
  | (Extract<AssistantCitationLocator, { kind: "obligation" }> & {
      title: string;
      dueOn: string;
      status: "open" | "completed";
      ruleReference: string;
    });

export type LoadAssistantSource = (
  locator: AssistantCitationLocator,
  signal: AbortSignal,
) => Promise<AssistantSource | null>;
