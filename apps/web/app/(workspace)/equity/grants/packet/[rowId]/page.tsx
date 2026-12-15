import { PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  considerGrantPacket,
  readGrantPacket,
  type GrantPacket,
} from "../../../../../../lib/equity/grant-packet";
import { isVestingCommencementPending } from "../../../../../../lib/equity/grants";
import { requireWorkspaceMembership } from "../../../../../../lib/workspace/membership";
import { Sources } from "../../sources";
import {
  CalculatedVestingInstallments,
  RecordedVestingInstallments,
  recordedVestingInstallments,
  VestingTerms,
} from "../../vesting";
import { PacketReviewForm } from "./review-form";

function PostedSource({
  source,
  label,
}: {
  source: GrantPacket["issuance"];
  label: string;
}) {
  return (
    <div className="grid gap-2">
      <Sources
        id={source.transaction_id}
        evidence={new Map([[source.transaction_id, source]])}
      />
      <details>
        <summary className="w-fit cursor-pointer font-semibold">
          {label}
        </summary>
        <pre className="whitespace-pre-wrap wrap-anywhere">
          {JSON.stringify(source.record, null, 2)}
        </pre>
      </details>
    </div>
  );
}

function awardDescription({ issuance, restrictedStock }: GrantPacket) {
  if (restrictedStock) return { type: "Restricted stock", unit: "share" };
  const { compensation_type: type, option_grant_type: legacyType } =
    issuance.record;
  switch (type === "OPTION" ? (legacyType ?? type) : type) {
    case "RSU":
      return { type: "Restricted stock units", unit: "restricted stock unit" };
    case "OPTION_ISO":
    case "ISO":
      return { type: "Incentive stock options", unit: "option" };
    case "OPTION_NSO":
    case "NSO":
      return { type: "Nonqualified stock options", unit: "option" };
    case "CSAR":
      return {
        type: "Cash-settled stock appreciation rights",
        unit: "stock appreciation right",
      };
    case "SSAR":
      return {
        type: "Stock-settled stock appreciation rights",
        unit: "stock appreciation right",
      };
    default:
      return { type: "Stock options", unit: "option" };
  }
}

export default async function GrantPacketPage({
  params,
}: PageProps<"/equity/grants/packet/[rowId]">) {
  const { membership } = await requireWorkspaceMembership();
  if (membership.role !== "admin") notFound();
  const { rowId } = await params;
  const data = await readGrantPacket(membership.company_id, rowId);
  if (!data) notFound();

  const { packet, binding } = data;
  const {
    issuance,
    recipient,
    terms,
    expiresOn,
    awardInstallments,
    stockInstallments,
    restrictedStock,
  } = packet;
  const { record } = issuance;
  const award = awardDescription(packet);
  const quantity = String(record.quantity);
  const unit = /^0*1(?:\.0+)?$/u.test(quantity) ? award.unit : `${award.unit}s`;
  const installments = recordedVestingInstallments(record);
  const calculatedInstallments = restrictedStock
    ? stockInstallments
    : awardInstallments;
  const commencementPending = isVestingCommencementPending(record);
  const disclosures = [
    ["Recorded vesting terms", terms],
    ["Stock plan", packet.plan],
    ["Stock class", packet.stockClass],
  ] as const;
  async function reviewAction(form: FormData) {
    "use server";
    return considerGrantPacket(binding, form);
  }

  return (
    <div className="grid min-w-0 gap-5 wrap-anywhere">
      <PageHeader title="Draft grant packet" />
      <Link
        href="/equity/grants"
        prefetch={false}
        className="w-fit text-accent underline underline-offset-2"
      >
        Back to equity plans and grants
      </Link>
      <section
        aria-labelledby="grant-packet-summary"
        className="grid gap-3 rounded-card border border-dashed border-outline-subtle p-3"
      >
        <h2 id="grant-packet-summary" className="text-lg font-semibold">
          Original grant
        </h2>
        <p>
          Issuer <bdi>{packet.issuer.legalName}</bdi>
        </p>
        <p>
          Original grantee <bdi>{packet.holder.legalName}</bdi>
          {" · "}
          <bdi>{packet.holder.id}</bdi>
        </p>
        <p>
          Award type <bdi>{award.type}</bdi>
        </p>
        <p>
          Issued{" "}
          <time dateTime={String(record.date)}>{String(record.date)}</time>
          {" · "}
          <bdi>{quantity}</bdi> {unit}
        </p>
        {expiresOn && (
          <p>
            Award expiry <time dateTime={expiresOn}>{expiresOn}</time>
          </p>
        )}
        <p>
          Ledger revision <bdi>{packet.revision}</bdi>
          {" · Through "}
          <time dateTime={packet.asOf}>{packet.asOf}</time> (UTC)
        </p>
        <div className="grid gap-2">
          <h3 className="font-semibold">Vesting terms</h3>
          <VestingTerms
            source={record}
            terms={terms}
            commencementPending={commencementPending}
          />
          <RecordedVestingInstallments
            installments={installments}
            expiresOn={expiresOn}
            heading="h4"
          />
          <CalculatedVestingInstallments
            installments={calculatedInstallments}
            expiresOn={expiresOn}
            stock={restrictedStock}
            unit={restrictedStock ? award.unit : undefined}
            heading="h4"
          />
          {!terms &&
            !commencementPending &&
            typeof record.vesting_start_date !== "string" &&
            installments.length === 0 && <p>No vesting terms are recorded.</p>}
        </div>
        <PostedSource source={issuance} label="Recorded grant terms" />
        {disclosures.map(([label, record]) =>
          record ? (
            <details key={label}>
              <summary className="w-fit cursor-pointer font-semibold">
                {label}
              </summary>
              <pre className="whitespace-pre-wrap wrap-anywhere">
                {JSON.stringify(record, null, 2)}
              </pre>
            </details>
          ) : null,
        )}
        {packet.events.map((event) => (
          <PostedSource
            key={event.transaction_id}
            source={event}
            label="Recorded vesting event"
          />
        ))}
        {packet.restrictedStock && (
          <p>
            Ask counsel or a tax adviser to review possible 83(b) relevance for
            this restricted-stock issuance. Source{" "}
            <bdi>{issuance.transaction_id}</bdi>.
          </p>
        )}
      </section>
      <section aria-labelledby="grant-packet-signature" className="grid gap-3">
        <h2 id="grant-packet-signature" className="text-lg font-semibold">
          Signature request review
        </h2>
        {recipient ? (
          <p>
            Proposed recipient <bdi>{recipient.legalName}</bdi>
            {" · "}
            <bdi>{recipient.email}</bdi>
          </p>
        ) : (
          <p>A single named recipient with an email address is required.</p>
        )}
        <dl className="grid gap-2">
          <div>
            <dt>Proposed signature document version</dt>
            <dd>
              <bdi>
                {issuance.instrument?.document_version_id ?? "Unavailable"}
              </bdi>
            </dd>
          </div>
          <div>
            <dt>Corporate consent evidence version</dt>
            <dd>
              <bdi>
                {issuance.consent?.document_version_id ?? "Unavailable"}
              </bdi>
            </dd>
          </div>
        </dl>
        <p>Signature requests are unavailable until signing is enabled.</p>
        {recipient && issuance.instrument && issuance.consent && (
          <PacketReviewForm reviewAction={reviewAction} />
        )}
      </section>
    </div>
  );
}
