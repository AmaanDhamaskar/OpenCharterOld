import "server-only";

import Link from "next/link";
import { Identity } from "../../../../components/equity/cap-table/table";
import type { GrantEvidence } from "../../../../lib/equity/grants";
import { vaultPath } from "../../../../lib/vault/paths";

export function Sources({
  id,
  evidence,
}: {
  id: string;
  evidence: GrantEvidence;
}) {
  const source = evidence.get(id);
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
      <Identity label={{ name: "Source", id }} />
      {source &&
        (["instrument", "consent"] as const).map((kind) => {
          const version = source[kind];
          return version ? (
            <Link
              key={kind}
              href={vaultPath("equity", {
                documentId: version.document_id,
                versionId: version.document_version_id,
              })}
              prefetch={false}
              className="text-accent underline underline-offset-2"
            >
              Open {kind} version
            </Link>
          ) : (
            <span key={kind} className="text-text-secondary">
              No accessible {kind} version
            </span>
          );
        })}
    </div>
  );
}

export function Shares({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-text-secondary">{label}</dt>
      <dd className="tabular-nums">
        <bdi>{value}</bdi>
      </dd>
    </div>
  );
}
