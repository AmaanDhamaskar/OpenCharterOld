import styles from "./results.module.css";
import { CitationControl, CivilDate, groupDigits } from "./presentation";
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
              <bdi>{subjectLabel?.trim() ? subjectLabel : subject}</bdi>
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
                    Class <bdi>{value.basisClassId}</bdi>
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
                  <bdi>{ocfId}</bdi>
                  {` · Revision ${postedRevision}, line ${position}`}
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

const visibleTitleCharacter =
  /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Control}\u2800]/u;

function VaultCitation({
  source,
  onOpenCitation,
}: {
  source: VaultResult["original"][number];
  onOpenCitation?: OpenCitation;
}) {
  const { documentId, versionId, title, page, start, end } = source;
  const hasVisibleTitle = visibleTitleCharacter.test(title);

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
        {hasVisibleTitle ? (
          " · "
        ) : (
          <>
            Document version <bdi className="font-mono">{versionId}</bdi>
            {" · "}
          </>
        )}
        Page {page} · Offset {start}–{end}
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
