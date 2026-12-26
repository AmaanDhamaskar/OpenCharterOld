import { Badge, EmptyState, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import type { Obligation } from "../../../../lib/compliance/operations";
import { vaultPath } from "../../../../lib/vault/paths";
import {
  cadences,
  compliancePath,
  displayDate,
  obligationPath,
  statusLabel,
} from "./model";
import { evidenceVersionLabel } from "./reads";

export function ObligationUnavailable() {
  return (
    <>
      <PageHeader title="Compliance" />
      <EmptyState
        title="Obligation unavailable"
        description="Reload the page to try again."
        action={
          <Link href={compliancePath} prefetch={false} className="oc-button">
            Back to obligations
          </Link>
        }
      />
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1 px-4 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="font-semibold">{label}</dt>
      <dd className="min-w-0 wrap-anywhere text-text-secondary">{children}</dd>
    </div>
  );
}

type Evidence = {
  documentId: string;
  versionId: string;
  title: string;
  versionNumber: number;
};

export function ObligationDetail({
  row,
  owner,
  evidence,
}: {
  row: Obligation;
  owner: string;
  evidence: Evidence | null | undefined;
}) {
  return (
    <div className="grid min-w-0 gap-4 wrap-anywhere">
      <PageHeader
        title={row.title}
        action={<Badge>{statusLabel[row.status]}</Badge>}
      />
      <nav aria-label="Obligation actions" className="flex flex-wrap gap-2">
        <Link href={compliancePath} className="oc-button" prefetch={false}>
          Back to obligations
        </Link>
        {row.status === "open" && (
          <>
            <Link
              href={obligationPath(row.id, "edit")}
              className="oc-button"
              prefetch={false}
            >
              Edit obligation
            </Link>
            <Link
              href={obligationPath(row.id, "close")}
              className="oc-button"
              data-variant="primary"
              prefetch={false}
            >
              Complete obligation
            </Link>
            <Link
              href={obligationPath(row.id, "propose")}
              className="oc-button"
              prefetch={false}
            >
              Propose closure
            </Link>
          </>
        )}
      </nav>
      <dl className="min-w-0 divide-y divide-outline-subtle rounded-card border border-outline-subtle">
        <Fact label="Owner">
          <bdi>{owner}</bdi>
        </Fact>
        <Fact label="Due date">
          <time dateTime={row.due_on}>{displayDate(row.due_on)}</time>
        </Fact>
        <Fact label="Schedule">
          {row.cadence ? `${cadences[row.cadence]} recurrence` : "Deadline"}
        </Fact>
        {row.status === "completed" && (
          <Fact label="Completed">
            <time dateTime={row.completed_at}>
              {displayDate(row.completed_at)} UTC
            </time>
          </Fact>
        )}
      </dl>
      <section aria-labelledby="obligation-rule" className="grid min-w-0 gap-2">
        <h2 id="obligation-rule" className="text-base font-semibold">
          Manually entered rule
        </h2>
        <dl className="min-w-0 divide-y divide-outline-subtle rounded-card border border-outline-subtle">
          <Fact label="Rule reference">
            <bdi>{row.rule_reference}</bdi>
          </Fact>
          <Fact label="Source citation">
            <bdi>{row.source_citation}</bdi>
          </Fact>
          <Fact label="Last reviewed date">
            <time dateTime={row.last_reviewed_on}>
              {displayDate(row.last_reviewed_on)}
            </time>
          </Fact>
        </dl>
      </section>
      {row.status === "completed" && (
        <section
          aria-labelledby="obligation-evidence"
          className="grid min-w-0 gap-2"
        >
          <h2 id="obligation-evidence" className="text-base font-semibold">
            Completion evidence
          </h2>
          {evidence ? (
            <Link
              href={vaultPath("compliance", evidence)}
              prefetch={false}
              className="w-fit min-w-0 wrap-anywhere text-accent underline underline-offset-2"
            >
              <bdi>
                {evidenceVersionLabel(
                  evidence.title,
                  evidence.documentId,
                  evidence.versionNumber,
                )}
              </bdi>
            </Link>
          ) : (
            <p className="text-text-secondary">Evidence unavailable</p>
          )}
        </section>
      )}
    </div>
  );
}
