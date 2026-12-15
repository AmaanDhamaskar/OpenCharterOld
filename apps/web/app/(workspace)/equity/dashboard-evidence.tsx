import "server-only";

import Link from "next/link";
import type { LedgerCheckFinding } from "@opencharter/equity/server";
import { Identity } from "../../../components/equity/cap-table/table";
import type { readEquityDashboard } from "../../../lib/equity/dashboard";
import { vaultPath } from "../../../lib/vault/paths";

type Dashboard = Extract<
  Awaited<ReturnType<typeof readEquityDashboard>>,
  { status: "ready" }
>;
type Evidence = Dashboard["evidence"];
type EvidenceLink = Evidence[number]["instrument"];

const linkClass = "text-accent underline underline-offset-2";

function VersionLink({ link, name }: { link: EvidenceLink; name: string }) {
  if (!link) return <span className="text-text-secondary">Link missing</span>;
  return (
    <Link
      href={vaultPath("equity", {
        documentId: link.document_id,
        versionId: link.document_version_id,
      })}
      prefetch={false}
      className={linkClass}
    >
      Open {name} version
    </Link>
  );
}

export function evidenceAnchors(evidence: Evidence) {
  return new Map(
    evidence.map(({ transaction_id }, index) => [
      transaction_id,
      `#transaction-evidence-${index + 1}`,
    ]),
  );
}

export function EvidenceReference({
  id,
  anchors,
}: {
  id: string;
  anchors: ReturnType<typeof evidenceAnchors>;
}) {
  const href = anchors.get(id);
  const identity = <Identity label={{ name: "", id }} />;
  return href ? (
    <Link href={href} prefetch={false} className={linkClass}>
      {identity}
    </Link>
  ) : (
    identity
  );
}

export function TransactionEvidence({ evidence }: { evidence: Evidence }) {
  const anchors = evidenceAnchors(evidence);
  return (
    <section
      aria-labelledby="equity-evidence-title"
      className="grid min-w-0 gap-3 wrap-anywhere"
    >
      <h2 id="equity-evidence-title" className="text-lg font-semibold">
        Transaction evidence
      </h2>
      {evidence.length === 0 ? (
        <p className="text-text-secondary">
          No posted transactions through this date.
        </p>
      ) : (
        <ul className="grid gap-3">
          {evidence.map(({ transaction_id, date, instrument, consent }) => (
            <li
              key={transaction_id}
              id={anchors.get(transaction_id)?.slice(1)}
              tabIndex={-1}
              className="grid gap-1 rounded-card border border-outline-subtle p-3 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <h3 className="font-semibold">
                <Identity
                  label={{ name: "Posted transaction", id: transaction_id }}
                />
              </h3>
              <time dateTime={date}>{date}</time>
              <dl className="grid gap-1 sm:grid-cols-2">
                <div>
                  <dt className="font-semibold">Instrument</dt>
                  <dd>
                    <VersionLink link={instrument} name="instrument" />
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold">Corporate consent</dt>
                  <dd>
                    <VersionLink link={consent} name="consent" />
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const findingTitles = {
  authorization_unknown: "Share authorization unknown",
  authorized_share_limit_exceeded: "Authorized share limit exceeded",
  plan_pool_overdrawn: "Plan pool overdrawn",
  grant_409a_review: "Grant valuation needs review",
  instrument_evidence_missing: "Missing instrument evidence",
  corporate_consent_missing: "Missing corporate consent",
  posting_approval_missing: "Missing posting approval",
  restricted_stock_83b_review: "Restricted stock review",
} satisfies Record<LedgerCheckFinding["code"], string>;

function CheckResult({
  finding,
  anchors,
}: {
  finding: LedgerCheckFinding;
  anchors: ReturnType<typeof evidenceAnchors>;
}) {
  const { calculation, code, date, severity, sourceIds, nextStep } = finding;
  return (
    <>
      <p className="font-semibold">{findingTitles[code]}</p>
      <p className="text-sm text-text-secondary">
        <span className="capitalize">{severity}</span> ·{" "}
        <time dateTime={date}>{date}</time>
      </p>
      {"outstandingShares" in calculation && (
        <p className="tabular-nums">
          Outstanding shares {calculation.outstandingShares}
          {" · Authorized shares "}
          {calculation.authorizedShares ?? "unknown"}
        </p>
      )}
      {"overdrawnShares" in calculation && (
        <p className="tabular-nums">
          Shares overdrawn {calculation.overdrawnShares}
        </p>
      )}
      <p>{nextStep}</p>
      <ul aria-label="Sources" className="flex flex-wrap gap-x-3">
        {sourceIds.map((id) => (
          <li key={id}>
            <EvidenceReference id={id} anchors={anchors} />
          </li>
        ))}
      </ul>
    </>
  );
}

const checkNames = {
  instruments: "Instruments",
  plans: "Stock plans",
  stock_vesting: "Stock vesting",
};

export function LedgerChecks({
  checks,
  evidence,
}: {
  checks: Dashboard["checks"];
  evidence: Evidence;
}) {
  const anchors = evidenceAnchors(evidence);
  return (
    <section
      aria-labelledby="equity-checks-title"
      className="grid min-w-0 gap-3 wrap-anywhere"
    >
      <h2 id="equity-checks-title" className="text-lg font-semibold">
        Ledger checks
      </h2>
      {checks.diagnostics.length > 0 && (
        <p role="status">
          Checks are incomplete. Unavailable checks include{" "}
          {checks.diagnostics.map(({ check }) => checkNames[check]).join(", ")}.
        </p>
      )}
      {checks.findings.length === 0 ? (
        <p className="text-text-secondary">
          No current findings from completed checks.
        </p>
      ) : (
        <ul className="grid gap-3">
          {checks.findings.map((finding) => (
            <li
              key={JSON.stringify([
                finding.code,
                finding.subjectId,
                finding.date,
              ])}
              className="grid gap-1 rounded-card border border-outline-subtle p-3"
            >
              <CheckResult finding={finding} anchors={anchors} />
            </li>
          ))}
        </ul>
      )}
      {checks.historicalFindings.length > 0 && (
        <details>
          <summary className="w-fit cursor-pointer font-semibold">
            Historical findings
          </summary>
          <ul className="mt-2 grid gap-3">
            {checks.historicalFindings.map(({ finding, closing, status }) => (
              <li
                key={JSON.stringify([
                  finding.code,
                  finding.subjectId,
                  finding.date,
                ])}
                className="grid gap-1 rounded-card border border-outline-subtle p-3"
              >
                <CheckResult finding={finding} anchors={anchors} />
                <p>
                  <span className="capitalize">{status}</span> on{" "}
                  <time dateTime={closing.date}>{closing.date}</time>
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
