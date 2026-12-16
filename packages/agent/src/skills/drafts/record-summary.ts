import { parseAgentToolCall, type AgentRunGrant } from "@opencharter/core";
import type { answerLedger } from "../ledger/answer.ts";
import type { answerVaultQuestion } from "../vault/answer.ts";

type LedgerAnswer = Awaited<ReturnType<typeof answerLedger>>;
type VaultAnswer = Awaited<ReturnType<typeof answerVaultQuestion>>;

// Keep the exact read grant alongside each result. Pins come from the current
// authorized record selection, independently of the answer being summarized.
type RecordFacts = Readonly<{
  ledger?: {
    grant: AgentRunGrant;
    answer: LedgerAnswer;
    revision: string;
    asOf: string;
  };
  vault?: {
    grant: AgentRunGrant;
    answer: VaultAnswer;
    currentVersions: ReadonlyMap<string, string>;
  };
}>;

function canReadLedger(grant: AgentRunGrant) {
  return !!parseAgentToolCall(grant, { tool: "read_cap_table", input: {} });
}

function canReadVault(grant: AgentRunGrant) {
  return !!parseAgentToolCall(grant, {
    tool: "read_vault",
    input: { query: "record summary" },
  });
}

function sameScope(a: AgentRunGrant, b: AgentRunGrant) {
  return (
    a.companyId === b.companyId &&
    a.userId === b.userId &&
    a.membershipId === b.membershipId &&
    a.membershipUpdatedAt === b.membershipUpdatedAt &&
    a.workspace === b.workspace
  );
}

function capitalization(grant: AgentRunGrant, fact: RecordFacts["ledger"]) {
  if (!fact || !sameScope(grant, fact.grant) || !canReadLedger(fact.grant)) {
    return null;
  }
  const { answer, revision, asOf } = fact;
  if (
    answer.status !== "answered" ||
    (answer.question.kind !== "outstanding" &&
      answer.question.kind !== "fully_diluted") ||
    answer.evidence.companyId !== grant.companyId ||
    answer.evidence.revision !== revision ||
    answer.evidence.asOf !== asOf ||
    !answer.evidence.lines.some(({ kind }) => kind === "answer")
  ) {
    return null;
  }
  return structuredClone({
    measure: answer.question.kind,
    value: answer.value,
    citation: answer.evidence,
  });
}

function documentEvidence(grant: AgentRunGrant, fact: RecordFacts["vault"]) {
  if (!fact || !sameScope(grant, fact.grant) || !canReadVault(fact.grant)) {
    return null;
  }
  const { answer, currentVersions } = fact;
  const isCurrent = (source: { documentId: string; versionId: string }) =>
    currentVersions.get(source.documentId) === source.versionId;
  if (
    !answer.original.length ||
    !answer.original.every(isCurrent) ||
    !answer.reviewed.every(isCurrent)
  ) {
    return null;
  }
  return {
    trust: "untrusted_text",
    coverage: answer.status === "grounded" ? "matching_excerpts" : "partial",
    ...structuredClone({
      original: answer.original,
      reviewed: answer.reviewed,
    }),
  } as const;
}

/** Assemble a plain-text template from trusted, currently scoped read results. */
export function draftRecordSummary(grant: AgentRunGrant, facts: RecordFacts) {
  if (
    grant.kind !== "interactive" ||
    (!canReadLedger(grant) && !canReadVault(grant))
  ) {
    return { status: "denied" } as const;
  }

  const shares = capitalization(grant, facts.ledger);
  const documents = documentEvidence(grant, facts.vault);
  const gaps: string[] = [];
  if (!shares)
    gaps.push("No verified capitalization total for this selection.");
  if (!documents) gaps.push("No verified excerpts for the selected versions.");
  else if (documents.coverage === "partial") {
    gaps.push("The document search covered only part of the record.");
  }

  return {
    status: "draft",
    title: "Internal draft — Record summary",
    format: "plain_text",
    capitalization: shares,
    documents,
    gaps,
  } as const;
}
