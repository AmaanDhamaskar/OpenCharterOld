import "server-only";

import type { CapTable } from "@opencharter/equity/server";
import { Identity } from "../../../components/equity/cap-table/table";
import { EvidenceReference, evidenceAnchors } from "./dashboard-evidence";

type Financings = CapTable["financings"];
type FinancingDetails = Extract<Financings, { ok: true }>["value"];
type Issuance = FinancingDetails["issuances"][number];

const moneyLabels = {
  investment_amount: "Investment amount",
  share_price: "Share price",
  cost_basis: "Cost basis",
  purchase_price: "Purchase price",
  exercise_price: "Exercise price",
  base_price: "Base price",
} satisfies Record<Issuance["recordedAmounts"][number]["field"], string>;

const instrumentLabels: Partial<Record<Issuance["objectType"], string>> = {
  TX_STOCK_ISSUANCE: "Stock",
  TX_CONVERTIBLE_ISSUANCE: "Convertible",
  TX_WARRANT_ISSUANCE: "Warrant",
  TX_EQUITY_COMPENSATION_ISSUANCE: "Equity compensation",
  TX_PLAN_SECURITY_ISSUANCE: "Plan security",
};

function IssuanceDetails({
  issuance,
  anchors,
}: {
  issuance: Issuance;
  anchors: ReturnType<typeof evidenceAnchors>;
}) {
  const { date, investor, instrument, quantity } = issuance;
  const recordedValue = issuance.sharePriceTimesQuantity;
  return (
    <li className="grid gap-1 border-t border-outline-subtle pt-2">
      <h4 className="font-semibold">
        <Identity label={{ name: investor.legalName, id: investor.id }} />
      </h4>
      <p>
        {instrumentLabels[issuance.objectType] ?? issuance.objectType}
        {" issued "}
        <time dateTime={date}>{date}</time>
      </p>
      {instrument.stockClass && <Identity label={instrument.stockClass} />}
      {instrument.convertibleType && (
        <p>
          <bdi>{instrument.convertibleType}</bdi>
        </p>
      )}
      {instrument.compensationType && (
        <p>
          <bdi>{instrument.compensationType}</bdi>
        </p>
      )}
      <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1">
        {quantity !== undefined && (
          <>
            <dt>Recorded quantity</dt>
            <dd className="tabular-nums">{quantity}</dd>
          </>
        )}
        {issuance.recordedAmounts.map(({ field, amount, currency }) => (
          <div key={field} className="contents">
            <dt>{moneyLabels[field]}</dt>
            <dd className="tabular-nums">
              {currency} {amount}
            </dd>
          </div>
        ))}
        {recordedValue && (
          <>
            <dt>Value at recorded share price</dt>
            <dd className="tabular-nums">
              {recordedValue.currency} {recordedValue.amount}
            </dd>
          </>
        )}
        {issuance.considerationText && (
          <>
            <dt>Recorded consideration</dt>
            <dd>
              <bdi>{issuance.considerationText}</bdi>
            </dd>
          </>
        )}
        <dt>Security</dt>
        <dd>
          <Identity label={{ name: "", id: issuance.securityId }} />
        </dd>
        <dt>Issuance transaction</dt>
        <dd>
          <EvidenceReference id={issuance.issuanceId} anchors={anchors} />
        </dd>
        {issuance.parent && (
          <>
            <dt>Parent transaction</dt>
            <dd>
              <EvidenceReference
                id={issuance.parent.transactionId}
                anchors={anchors}
              />
            </dd>
          </>
        )}
      </dl>
    </li>
  );
}

export function CompletedFinancings({
  financings,
  evidence,
}: {
  financings: Financings;
  evidence: Parameters<typeof evidenceAnchors>[0];
}) {
  const anchors = evidenceAnchors(evidence);
  const completed = financings.ok ? financings.value : null;
  const byId = new Map<string, Issuance>(
    completed?.issuances.map((issuance) => [issuance.issuanceId, issuance]),
  );
  return (
    <section
      aria-labelledby="equity-financings-title"
      className="grid min-w-0 gap-3 wrap-anywhere"
    >
      <h2 id="equity-financings-title" className="text-lg font-semibold">
        Completed financings
      </h2>
      {completed === null ? (
        <p role="status">Financing details are unavailable.</p>
      ) : completed.financings.length === 0 ? (
        <p className="text-text-secondary">
          No completed financings through this date.
        </p>
      ) : (
        <>
          <ul className="grid gap-3">
            {completed.financings.map(
              ({ financingId, name, date, issuanceIds }) => (
                <li
                  key={financingId}
                  className="grid gap-2 rounded-card border border-outline-subtle p-3"
                >
                  <h3 className="font-semibold">
                    <Identity label={{ name, id: financingId }} />
                  </h3>
                  <time dateTime={date}>{date}</time>
                  <ul className="grid gap-2">
                    {issuanceIds.map((id) => {
                      const issuance = byId.get(id);
                      return (
                        issuance && (
                          <IssuanceDetails
                            key={id}
                            issuance={issuance}
                            anchors={anchors}
                          />
                        )
                      );
                    })}
                  </ul>
                </li>
              ),
            )}
          </ul>
          {completed.linkedTransactions.length > 0 && (
            <details>
              <summary className="w-fit cursor-pointer font-semibold">
                Related financing transactions
              </summary>
              <ul className="mt-2 grid gap-2">
                {completed.linkedTransactions.map(
                  ({ transactionId, objectType, date }) => (
                    <li key={transactionId}>
                      <bdi>{objectType}</bdi> ·{" "}
                      <time dateTime={date}>{date}</time>
                      <EvidenceReference id={transactionId} anchors={anchors} />
                    </li>
                  ),
                )}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
