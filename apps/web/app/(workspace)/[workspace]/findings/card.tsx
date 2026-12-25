import { Button, Dialog } from "@opencharter/ui";
import Link from "next/link";
import { useRef, useState, type SubmitEvent } from "react";
import {
  CivilDate,
  UtcTime,
} from "../../../../components/agent/results/presentation.tsx";
import { vaultPath } from "../../../../lib/vault/paths.ts";
import { workspacePages } from "../../../../lib/workspace/routes.ts";
import { obligationPath } from "../../compliance/_obligations/model.ts";
import { dismissalReasons, type FindingRow } from "./model.ts";

const titles = {
  manual_deadline: "Recorded obligation deadline",
  corporate_consent_missing: "Missing corporate consent",
  instrument_evidence_missing: "Missing instrument evidence",
  instrument_evidence_unavailable: "Instrument evidence unavailable",
  signature_evidence_missing: "Missing signature evidence",
  instrument_term_mismatch: "Reviewed instrument term differs",
} satisfies Record<FindingRow["kind"], string>;

const termLabels = {
  amount: "Investment amount",
  valuationCap: "Valuation cap",
} satisfies Record<NonNullable<FindingRow["term_field"]>, string>;

const linkClass = "text-accent underline underline-offset-2";

export function FindingCard({
  row,
  onDismiss,
}: {
  row: FindingRow;
  onDismiss?: (input: unknown) => Promise<void>;
}) {
  const title = titles[row.kind];
  const titleId = `finding-${row.finding_id}`;
  const workspace = workspacePages[row.workspace_scope].label;
  return (
    <article
      aria-labelledby={titleId}
      className="grid gap-3 py-4 wrap-anywhere"
    >
      <h3 id={titleId} className="font-semibold">
        {title}
      </h3>
      <dl className="grid min-w-0 gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-semibold">Severity</dt>
          <dd>{row.severity === "high" ? "High" : "Medium"}</dd>
        </div>
        <div>
          <dt className="font-semibold">Deadline</dt>
          <dd>
            {row.deadline ? <CivilDate date={row.deadline} /> : "Unknown"}
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Last detected</dt>
          <dd>
            <UtcTime timestamp={row.last_detected_at} />
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Workspace</dt>
          <dd>{workspace}</dd>
        </div>
        <div>
          <dt className="font-semibold">Owner</dt>
          <dd>Unassigned</dd>
        </div>
        <div>
          <dt className="font-semibold">Finding version</dt>
          <dd>{row.version}</dd>
        </div>
        {row.term_field && (
          <div>
            <dt className="font-semibold">Reviewed term</dt>
            <dd>{termLabels[row.term_field]}</dd>
          </div>
        )}
        <div className="sm:col-span-2">
          <dt className="font-semibold">Source record</dt>
          <dd>
            {row.workspace_scope === "compliance"
              ? "Manual obligation"
              : "Posted Equity row"}{" "}
            <bdi className="font-mono">{row.source_id}</bdi>
          </dd>
          <dd>
            <Link
              href={
                row.workspace_scope === "compliance"
                  ? obligationPath(row.source_id)
                  : `/equity/findings/${row.source_id}`
              }
              prefetch={false}
              className={linkClass}
            >
              {row.workspace_scope === "compliance"
                ? "Open obligation"
                : "Open posted transaction"}
            </Link>
          </dd>
        </div>
        {row.document_id && row.document_version_id && (
          <div className="sm:col-span-2">
            <dt className="font-semibold">Instrument evidence</dt>
            <dd>
              <Link
                href={vaultPath("equity", {
                  documentId: row.document_id,
                  versionId: row.document_version_id,
                })}
                prefetch={false}
                className={linkClass}
              >
                Open exact instrument version
              </Link>
            </dd>
          </div>
        )}
        <div className="sm:col-span-2">
          <dt className="font-semibold">Suggested next step</dt>
          <dd>{row.proposed_next_step}</dd>
        </div>
      </dl>
      {onDismiss && (
        <DismissFinding row={row} title={title} onDismiss={onDismiss} />
      )}
    </article>
  );
}

function DismissFinding({
  row,
  title,
  onDismiss,
}: {
  row: FindingRow;
  title: string;
  onDismiss: (input: unknown) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = useRef<HTMLButtonElement>(null);

  function changeOpen(value: boolean) {
    setOpen(value);
    setReason("");
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reason) return;
    void onDismiss({ findingId: row.finding_id, version: row.version, reason });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={changeOpen}
      title="Dismiss finding"
      description={`Dismiss ${title.toLowerCase()}, version ${row.version}. This finding returns if its facts change.`}
      trigger={
        <Button
          className="w-fit"
          aria-label={`Dismiss finding for ${row.source_id}`}
        >
          Dismiss finding
        </Button>
      }
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        cancel.current?.focus();
      }}
    >
      <form onSubmit={submit} className="grid gap-3">
        <p className="wrap-anywhere">Source record {row.source_id}</p>
        <p>
          The receipt records who dismissed the finding and when. The reason is
          used for confirmation only.
        </p>
        <label className="grid gap-1">
          Reason
          <select
            className="oc-input"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
          >
            <option value="">Choose a reason</option>
            {Object.entries(dismissalReasons).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button ref={cancel} onClick={() => changeOpen(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!reason}>
            Confirm dismissal
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
