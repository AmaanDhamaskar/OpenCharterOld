"use client";

import { useId } from "react";
import { StatusPill } from "@opencharter/ui";
import { LedgerEvidence, VaultEvidence } from "./evidence";
import { FinancingDraft } from "./financing-draft";
import {
  CitationControl,
  CivilDate,
  hasVisibleText,
  UtcTime,
} from "./presentation";
import styles from "./results.module.css";
import type {
  AssistantResult,
  FinancingProposal,
  OpenCitation,
} from "./result-types";

export type {
  AssistantCitationLocator,
  AssistantResult,
  FinancingProposal,
} from "./result-types";

const headings = {
  ledger_answer: ["Capitalization answer", "Cited answer", "info"],
  vault_answer: ["Document answer", "Cited answer", "info"],
  obligations_answer: ["Obligations answer", "Record answer", "info"],
  record_draft: ["Record summary", "Draft", "info"],
  financing_draft: ["Financing assumptions", "Draft", "info"],
  pending_action: ["Close an obligation", "Pending approval", "warning"],
  incomplete: ["Incomplete answer", "Incomplete", "warning"],
  failure: ["Request ended", "No answer", "warning"],
} as const satisfies Record<
  AssistantResult["kind"],
  readonly [string, string, "info" | "warning"]
>;

const incompleteMessages = {
  missing_evidence: "The requested evidence was unavailable.",
  partial_record: "The available records cover only part of the request.",
  unsupported: "The assistant couldn’t answer this request.",
} satisfies Record<
  Extract<AssistantResult, { kind: "incomplete" }>["reason"],
  string
>;

const failureMessages = {
  denied: "You don’t have access to this request or its records.",
  cancelled: "The request was cancelled.",
  timeout: "The request took too long.",
  budget: "The model budget for this request was unavailable.",
  unavailable: "The assistant couldn’t complete this request.",
} satisfies Record<
  Extract<AssistantResult, { kind: "failure" }>["code"],
  string
>;

type Props = {
  result: AssistantResult;
  onOpenCitation?: OpenCitation;
  onConfirmSimulatorHandoff?: (
    proposal: Readonly<FinancingProposal>,
  ) => void | Promise<void>;
};

/** Render a final result delivered by the verified T79 browser stream. */
export function AssistantResults(props: Props) {
  const headingId = useId();
  const { result } = props;
  const [heading, label, tone] = headings[result.kind];
  const draft =
    result.kind === "record_draft" || result.kind === "financing_draft";

  return (
    <article
      aria-labelledby={headingId}
      className={draft ? "oc-card oc-draft" : "oc-card"}
    >
      <header className={styles.header}>
        <h2 id={headingId}>{heading}</h2>
        <StatusPill tone={tone}>{label}</StatusPill>
      </header>
      <ResultBody {...props} />
    </article>
  );
}

function ResultBody({
  result,
  onOpenCitation,
  onConfirmSimulatorHandoff,
}: Props) {
  switch (result.kind) {
    case "ledger_answer":
      return (
        <LedgerEvidence
          ledger={result.ledger}
          onOpenCitation={onOpenCitation}
        />
      );
    case "vault_answer":
      return (
        <VaultEvidence vault={result.vault} onOpenCitation={onOpenCitation} />
      );
    case "obligations_answer":
      return result.obligations.length ? (
        <ul className={styles.evidence} aria-label="Obligation records">
          {result.obligations.map(
            ({ obligationId, revision, title, dueOn, status }, index) => (
              <li key={`${obligationId}:${revision}:${index}`}>
                <CitationControl
                  locator={{ kind: "obligation", obligationId, revision }}
                  onOpenCitation={onOpenCitation}
                >
                  <span>
                    <bdi>{title}</bdi>
                    {!hasVisibleText(title) && (
                      <span>
                        Obligation{" "}
                        <bdi className="font-mono">{obligationId}</bdi>
                      </span>
                    )}
                    {` · Revision ${revision}`}
                  </span>
                </CitationControl>
                <p className={styles.detail}>
                  {status === "open" ? "Open" : "Completed"} · Due{" "}
                  <CivilDate date={dueOn} />
                </p>
              </li>
            ),
          )}
        </ul>
      ) : (
        <p>No obligations were returned for this request.</p>
      );
    case "record_draft":
      return (
        <>
          <p>Review this summary against the cited records.</p>
          {(!result.ledger || !result.vault || result.partialSearch) && (
            <div className={styles.group}>
              <h3>Evidence gaps</h3>
              <ul className={styles.gaps}>
                {!result.ledger && (
                  <li>Capitalization evidence is unavailable.</li>
                )}
                {!result.vault && <li>Document excerpts are unavailable.</li>}
                {result.partialSearch && (
                  <li>The document search returned partial evidence.</li>
                )}
              </ul>
            </div>
          )}
          {result.ledger && (
            <LedgerEvidence
              ledger={result.ledger}
              onOpenCitation={onOpenCitation}
            />
          )}
          {result.vault && (
            <VaultEvidence
              vault={result.vault}
              onOpenCitation={onOpenCitation}
            />
          )}
        </>
      );
    case "financing_draft":
      return (
        <FinancingDraft
          proposal={result.proposal}
          onConfirmSimulatorHandoff={onConfirmSimulatorHandoff}
        />
      );
    case "pending_action":
      return (
        <>
          <p>
            This proposal would close the obligation. An authorized
            administrator must approve it separately in the approvals inbox.
          </p>
          <dl className={styles.facts}>
            <div>
              <dt>Proposed</dt>
              <dd>
                <UtcTime timestamp={result.proposedAt} />
              </dd>
            </div>
            <div>
              <dt>Expires</dt>
              <dd>
                <UtcTime timestamp={result.expiresAt} />
              </dd>
            </div>
          </dl>
          <div className={styles.group}>
            <h3>Record and evidence</h3>
            <ul className={styles.evidence}>
              <li>
                <CitationControl
                  locator={{
                    kind: "obligation",
                    obligationId: result.obligationId,
                    revision: result.obligationRevision,
                  }}
                  onOpenCitation={onOpenCitation}
                >
                  <span>
                    Obligation{" "}
                    <bdi className="font-mono">{result.obligationId}</bdi>
                    {` · Revision ${result.obligationRevision}`}
                  </span>
                </CitationControl>
              </li>
              <li>
                <CitationControl
                  locator={{
                    kind: "document_version",
                    documentId: result.evidence.document_id,
                    versionId: result.evidence.document_version_id,
                  }}
                  onOpenCitation={onOpenCitation}
                >
                  <span>
                    Evidence document version{" "}
                    <bdi className="font-mono">
                      {result.evidence.document_version_id}
                    </bdi>
                  </span>
                </CitationControl>
              </li>
            </ul>
          </div>
        </>
      );
    case "incomplete":
      return (
        <>
          <p>{incompleteMessages[result.reason]}</p>
          {result.vault ? (
            <VaultEvidence
              vault={result.vault}
              onOpenCitation={onOpenCitation}
            />
          ) : (
            <p>No excerpts are available for this answer.</p>
          )}
        </>
      );
    case "failure":
      return <p>{failureMessages[result.code]}</p>;
  }
}
