import styles from "./results.module.css";
import {
  CitationControl,
  CivilDate,
  groupDigits,
  hasVisibleText,
} from "./presentation";
import type { LedgerResult, OpenCitation, VaultResult } from "./result-types";

const ledgerLabels = {
  outstanding: "Outstanding shares",
  fully_diluted: "Fully diluted shares",
  holder: "Outstanding shares for holder",
  class: "Outstanding shares for class",
} satisfies Record<LedgerResult["question"]["kind"], string>;

function ledgerObjectLabel(objectType: string): string {
  const label = objectType
    .replace(/^(?:TX|CE)_/u, "")
    .replaceAll("_", " ")
    .trim()
    .toLowerCase();
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : objectType;
}

function LedgerIdentifier({ id }: { id: string }) {
  const characters = Array.from(id);
  const hasInvisibleCharacter = characters.some(
    (character) => character !== " " && !hasVisibleText(character),
  );
  const hasCollapsibleSpaces =
    id.startsWith(" ") || id.endsWith(" ") || id.includes("  ");
  if (!hasInvisibleCharacter && !hasCollapsibleSpaces) {
    return (
      <span>
        ID · <bdi className="font-mono">{id}</bdi>
      </span>
    );
  }

  const codePoints = characters
    .map((character) => {
      const hex = character.codePointAt(0)!.toString(16).toUpperCase();
      return `U+${hex.padStart(4, "0")}`;
    })
    .join(" ");

  return <bdi className="font-mono">ID code points ({codePoints})</bdi>;
}

export function LedgerEvidence({
  ledger,
  onOpenCitation,
}: {
  ledger: LedgerResult;
  onOpenCitation?: OpenCitation;
}) {
  const { question, value, evidence, subjectLabel } = ledger;
  const subject = "id" in question ? question.id : null;
  const equivalent = value.unit === "common-equivalent shares";

  return (
    <>
      <dl className={styles.facts}>
        <div>
          <dt>{ledgerLabels[question.kind]}</dt>
          <dd className={styles.amount}>
            {groupDigits(value.shares)} {value.unit}
          </dd>
        </div>
        {subject !== null && (
          <div>
            <dt>{question.kind === "holder" ? "Holder" : "Share class"}</dt>
            <dd>
              {subjectLabel && hasVisibleText(subjectLabel) ? (
                <bdi>{subjectLabel}</bdi>
              ) : (
                <LedgerIdentifier id={subject} />
              )}
            </dd>
          </div>
        )}
        <div>
          <dt>As of</dt>
          <dd>
            <CivilDate date={evidence.asOf} />
          </dd>
        </div>
        <div>
          <dt>Reporting basis</dt>
          <dd>
            {equivalent ? "Common-equivalent shares" : "Native shares"}
            {equivalent && (
              <>
                {" · "}
                {value.basisClassId === null ? (
                  "No basis class was supplied"
                ) : (
                  <>
                    Class <LedgerIdentifier id={value.basisClassId} />
                  </>
                )}
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>Ledger revision</dt>
          <dd>{evidence.revision}</dd>
        </div>
      </dl>
      <div className={styles.group}>
        <h3>Ledger evidence</h3>
        <ul className={styles.evidence}>
          {evidence.lines.map(
            ({ rowId, ocfId, objectType, postedRevision, position, kind }) => (
              <li key={rowId}>
                <CitationControl
                  locator={{
                    kind: "ledger_line",
                    revision: evidence.revision,
                    asOf: evidence.asOf,
                    rowId,
                    ocfId,
                    postedRevision,
                    position,
                  }}
                  onOpenCitation={onOpenCitation}
                >
                  <span>
                    <LedgerIdentifier id={ocfId} />
                    {` · Revision ${postedRevision}, line ${position}`}
                  </span>
                </CitationControl>
                <p className={styles.detail}>
                  {kind === "answer" ? "Answer source" : "Replay source"} ·{" "}
                  {ledgerObjectLabel(objectType)}
                </p>
              </li>
            ),
          )}
        </ul>
      </div>
    </>
  );
}

const fieldLabels = {
  party: "Party",
  effectiveDate: "Effective date",
  executionDate: "Execution date",
  expirationDate: "Expiration date",
  renewalDate: "Renewal date",
  amount: "Amount",
  liabilityCap: "Liability cap",
  valuationCap: "Valuation cap",
  governingLaw: "Governing law",
  noticePeriod: "Notice period",
  renewal: "Renewal",
  termination: "Termination",
  assignment: "Assignment",
  discount: "Discount",
} satisfies Record<VaultResult["reviewed"][number]["field"], string>;

function VaultCitation({
  source,
  onOpenCitation,
}: {
  source: VaultResult["original"][number];
  onOpenCitation?: OpenCitation;
}) {
  const { documentId, versionId, title, page, start, end } = source;

  return (
    <CitationControl
      locator={{
        kind: "document_span",
        documentId,
        versionId,
        page,
        start,
        end,
      }}
      onOpenCitation={onOpenCitation}
    >
      <span>
        <bdi>{title}</bdi>
        {hasVisibleText(title) && " · "}
        Document version <bdi className="font-mono">{versionId}</bdi>
        {" · "}Page {page} · Offset {start}–{end}
      </span>
    </CitationControl>
  );
}

export function VaultEvidence({
  vault,
  onOpenCitation,
}: {
  vault: VaultResult;
  onOpenCitation?: OpenCitation;
}) {
  return (
    <>
      <div className={styles.group}>
        <h3>Original excerpts</h3>
        <ul className={styles.evidence}>
          {vault.original.map((source) => (
            <li
              key={`${source.versionId}:${source.page}:${source.start}:${source.end}`}
            >
              <VaultCitation source={source} onOpenCitation={onOpenCitation} />
              <blockquote className={styles.quote} dir="auto">
                {source.quote}
              </blockquote>
            </li>
          ))}
        </ul>
      </div>
      {vault.reviewed.length > 0 && (
        <div className={styles.group}>
          <h3>Reviewed terms</h3>
          <ul className={styles.evidence}>
            {vault.reviewed.map((review) => (
              <li key={review.decisionId}>
                <p>
                  <strong>{fieldLabels[review.field]}</strong> ·{" "}
                  {review.action === "correct"
                    ? "Corrected in review"
                    : "Confirmed in review"}
                </p>
                <p className={styles.quote} dir="auto">
                  {review.reviewedValue}
                </p>
                <VaultCitation
                  source={review}
                  onOpenCitation={onOpenCitation}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
