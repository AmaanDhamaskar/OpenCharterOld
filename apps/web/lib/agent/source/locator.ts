import "server-only";

import type { Result } from "../evidence/contracts.ts";
import type { citationLocator } from "./protocol.ts";

type Locator = ReturnType<typeof citationLocator.parse>;

export function citedLedgerLine(
  result: Result,
  locator: Extract<Locator, { kind: "ledger_line" }>,
) {
  if (result.kind !== "ledger_answer" && result.kind !== "record_draft") return;
  const evidence = result.ledger?.evidence;
  if (
    !evidence ||
    evidence.revision !== locator.revision ||
    evidence.asOf !== locator.asOf
  )
    return;
  return evidence.lines.find(
    (line) =>
      line.rowId === locator.rowId &&
      line.ocfId === locator.ocfId &&
      line.postedRevision === locator.postedRevision &&
      line.position === locator.position,
  );
}

export function citedDocumentSpan(
  result: Result,
  locator: Extract<Locator, { kind: "document_span" }>,
) {
  if (
    result.kind !== "vault_answer" &&
    result.kind !== "record_draft" &&
    result.kind !== "incomplete"
  )
    return;
  const vault = result.vault;
  if (!vault) return;
  return [...vault.original, ...vault.reviewed].find(
    (span) =>
      span.documentId === locator.documentId &&
      span.versionId === locator.versionId &&
      span.page === locator.page &&
      span.start === locator.start &&
      span.end === locator.end,
  );
}

export function citesObligation(
  result: Result,
  { obligationId, revision }: Extract<Locator, { kind: "obligation" }>,
) {
  return result.kind === "pending_action"
    ? result.obligationId === obligationId &&
        result.obligationRevision === revision
    : result.kind === "obligations_answer" &&
        result.obligations.some(
          (row) =>
            row.obligationId === obligationId && row.revision === revision,
        );
}
