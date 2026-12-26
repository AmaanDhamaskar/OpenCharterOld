import { getEquityPermissions } from "@opencharter/core";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrivateEquityView } from "../../../../../components/equity/private-equity-view.tsx";
import { id as findingSourceId } from "../../../../../lib/agent/evidence/contracts.ts";
import { requireAgentPageMembership } from "../../../../../lib/agent/page-membership.ts";
import { createAgentSupabaseTransport } from "../../../../../lib/agent/run/transport.ts";
import { readBoundEquityLedgerWithEvidence } from "../../../../../lib/equity/ledger-read.ts";
import { allowsPrivateViewOpen } from "../../../../../lib/equity/private-view-request.ts";
import { visibleIdentifier } from "../../../../../lib/equity/visible-identifier.ts";

export default async function FindingEquitySource({
  params,
}: PageProps<"/[workspace]/findings/[rowId]">) {
  const { workspace, rowId } = await params;
  if (workspace !== "equity" || !findingSourceId.safeParse(rowId).success)
    notFound();
  const { membership, user } = await requireAgentPageMembership();
  const { company_id: companyId, role, workspace_scopes } = membership;
  if (
    user.is_anonymous !== false ||
    !getEquityPermissions({ role, workspace_scopes }).canReadLedger
  )
    notFound();

  const userId = user.id;
  async function openAction(search: string) {
    "use server";

    if (search || !(await allowsPrivateViewOpen())) return null;
    let ledger;
    try {
      ledger = await readBoundEquityLedgerWithEvidence(
        { mode: "initial", companyId, userId },
        decodeProposalJsonBytes,
        undefined,
        createAgentSupabaseTransport(),
      );
    } catch {
      return null;
    }

    const { snapshot } = ledger;
    const source = snapshot.postedEvidence.find(
      ({ transaction_row_id }) => transaction_row_id === rowId,
    );
    if (!source) return null;
    const row = snapshot.objects.find(
      ({ company_id, id, ocf_id }) =>
        company_id === companyId &&
        id === rowId &&
        ocf_id === source.transaction_id,
    );
    if (!row) return null;

    const payload = JSON.stringify(row.payload, null, 2).replace(
      /\p{Bidi_Control}/gu,
      visibleIdentifier,
    );

    return (
      <div className="grid min-w-0 gap-4 wrap-anywhere">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="font-semibold">OCF identifier</dt>
            <dd>
              <bdi>{visibleIdentifier(row.ocf_id)}</bdi>
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Ledger row ID</dt>
            <dd>
              <bdi>{row.id}</bdi>
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Posting revision and line</dt>
            <dd>
              Revision {row.ledger_revision}, line {row.position}
            </dd>
          </div>
        </dl>
        <details>
          <summary className="w-fit cursor-pointer font-semibold">
            Posted OCF record
          </summary>
          <pre className="mt-2 whitespace-pre-wrap" dir="ltr">
            {payload}
          </pre>
        </details>
      </div>
    );
  }

  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader
        title="Posted Equity transaction"
        action={
          <Link href="/equity/findings" prefetch={false} className="oc-button">
            Back to Equity findings
          </Link>
        }
      />
      <PrivateEquityView
        pathname={`/equity/findings/${rowId}`}
        openAction={openAction}
        pending="Opening posted transaction…"
        unavailable="The posted Equity transaction is unavailable."
      />
    </div>
  );
}
