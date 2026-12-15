import "server-only";

import type { SimulationResult } from "@opencharter/equity/server";
import styles from "./simulation-results.module.css";
import { Measure, ResultTable } from "./table";

const priceBasis = {
  cap: "Valuation cap",
  discount: "Discount",
  round: "Round price",
};

const allocationBasis = {
  check: "Cash check",
  included: "Pro rata within round",
  extra: "Pro rata above round",
  remainder: "Remaining whole shares",
};

export function FinancingResults({ result }: { result: SimulationResult }) {
  const { assumptions, financing, pool } = result;
  const { currency, pricingShares, participation } = assumptions;
  const { round, priceDisplay } = financing;
  const noteConversion =
    financing.kind === "notes" ? financing.conversion : null;
  const facts = [
    ["Pre-money valuation", `${round.preMoney} ${currency}`],
    ["Shares used to set the price", pricingShares],
    [`Pool shares added ${assumptions.pool.timing}`, pool.increaseShares],
    ["Base cash target", `${round.base.cashTarget} ${currency}`],
    ["Unallocated whole base shares", round.base.unallocatedShares],
    ["Unspent cash", `${round.unspentCash} ${currency}`],
  ];
  return (
    <section className={styles.group}>
      <h3>Financing</h3>
      <dl className={styles.facts}>
        <div>
          <dt>Round price per share</dt>
          <dd>
            <Measure
              display={`${priceDisplay} ${currency}`}
              exact={`${round.price} ${currency}`}
            />
          </dd>
        </div>
        <div>
          <dt>Cash shares issued</dt>
          <dd>
            <bdi>{round.classDelta.shares}</bdi> in{" "}
            <bdi>{round.classDelta.classId}</bdi>
          </dd>
        </div>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <bdi>{value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.note}>
        The round price uses pre-money valuation per pricing share. Cash
        allocations are rounded down to whole shares.
      </p>
      {participation && (
        <p>
          {participation.mode === "included"
            ? "Pro rata within the base round."
            : "Pro rata above the base round."}{" "}
          Participating holdings use <bdi>{participation.capitalization}</bdi>{" "}
          fully diluted share equivalents.
        </p>
      )}
      {round.holderDeltas.length > 0 && (
        <details className={styles.details}>
          <summary>Inspect cash allocations</summary>
          <ResultTable
            caption="Cash allocations by holder"
            columns={[
              "Holder",
              "Basis",
              "Target shares",
              "Shares issued",
              "Cash paid",
              "Unspent cash",
            ]}
          >
            {round.holderDeltas.map((row) => (
              <tr key={row.holderId}>
                <th scope="row">
                  <bdi>{row.holderId}</bdi>
                </th>
                <td>
                  {allocationBasis[row.source]}
                  {row.ownershipFraction !== undefined && (
                    <small className={styles.secondary}>
                      Ownership fraction <bdi>{row.ownershipFraction}</bdi>
                    </small>
                  )}
                </td>
                <td>{row.targetShares}</td>
                <td>{row.shares}</td>
                <td>{`${row.cashPaid} ${currency}`}</td>
                <td>{`${row.unspentCash} ${currency}`}</td>
              </tr>
            ))}
          </ResultTable>
        </details>
      )}
      {financing.kind === "safes" && (
        <>
          <p>
            {assumptions.includeSafeConversions
              ? "The round price includes converted SAFE shares."
              : "The round price excludes converted SAFE shares."}
          </p>
          <p>
            Fully diluted shares after SAFE conversion{" "}
            <bdi>{financing.conversion.conversionCapitalizationShares}</bdi>
            {" · "}Unissued fractional base cash shares{" "}
            <bdi>{financing.round.unissuedFractionalBaseShares}</bdi>
          </p>
          <ResultTable
            caption="SAFE conversions"
            columns={[
              "Instrument",
              "Destination",
              "Price per share",
              "Shares issued",
              "Unissued shares",
            ]}
          >
            {financing.conversion.conversions.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <bdi>{row.id}</bdi>
                </th>
                <td>
                  <bdi>{row.holderId}</bdi>
                  <bdi className={styles.secondary}>{row.classId}</bdi>
                </td>
                <td>
                  <bdi>{`${row.price} ${currency}`}</bdi>
                  <small className={styles.secondary}>
                    {priceBasis[row.reason]}
                  </small>
                  {row.mfnElection && (
                    <small className={styles.secondary}>
                      MFN terms{" "}
                      {row.mfnElection === "adopt" ? "adopted" : "declined"}
                    </small>
                  )}
                </td>
                <td>{row.wholeShares}</td>
                <td>{row.unissuedFractionalShares}</td>
              </tr>
            ))}
          </ResultTable>
        </>
      )}
      {noteConversion && (
        <>
          <p>The round quote is independent of note shares.</p>
          <p>
            Note conversion date{" "}
            <time dateTime={noteConversion.financing.conversionDate}>
              {noteConversion.financing.conversionDate}
            </time>
          </p>
          <ResultTable
            caption="Note conversions"
            columns={[
              "Instrument",
              "Destination",
              "Conversion balance",
              "Price per share",
              "Shares issued",
              "Conversion residuals",
            ]}
          >
            {noteConversion.conversions.map((row) => (
              <tr key={row.noteId}>
                <th scope="row">
                  <bdi>{row.noteId}</bdi>
                </th>
                <td>
                  <bdi>{row.holderId}</bdi>
                  <bdi className={styles.secondary}>{row.classId}</bdi>
                </td>
                <td>
                  <bdi>{`${row.conversionBasis.amount} ${currency}`}</bdi>
                  <small className={styles.secondary}>
                    Interest accrued{" "}
                    <bdi>{`${row.accruedInterest.amount} ${currency}`}</bdi>
                  </small>
                </td>
                <td>
                  <bdi>{`${row.conversionPrice.amount} ${currency}`}</bdi>
                  <small className={styles.secondary}>
                    {row.priceSources
                      .map((source) => priceBasis[source])
                      .join(", ")}
                  </small>
                </td>
                <td>
                  <bdi>{row.shares}</bdi>
                  <small className={styles.secondary}>
                    Entitlement <bdi>{row.exactShares}</bdi>
                  </small>
                </td>
                <td>
                  <bdi>{`${row.shareResidual.amount} shares`}</bdi>
                  <small className={styles.secondary}>
                    Conversion balance residual{" "}
                    <bdi>{`${row.moneyResidual.amount} ${currency}`}</bdi>
                  </small>
                  <small className={styles.secondary}>
                    Unconverted interest{" "}
                    <bdi>{`${row.unconvertedInterest.amount} ${currency}`}</bdi>
                  </small>
                </td>
              </tr>
            ))}
          </ResultTable>
        </>
      )}
    </section>
  );
}
