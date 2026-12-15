import "server-only";

import type { SimulationResult } from "@opencharter/equity/server";
import { FinancingResults } from "./financing";
import { OwnershipTables, positionName } from "./ownership";
import styles from "./simulation-results.module.css";
import { Measure, ResultTable } from "./table";

const exitTreatment = {
  common: "Common",
  retain: "Retain preference",
  convert: "Convert to common",
};

export function SimulationResults({ result }: { result: SimulationResult }) {
  const { baseline, ownership, waterfall } = result;
  const basis = ownership.classes.find(({ id }) => id === baseline.basisClassId);
  const basisName = basis ? positionName(basis) : baseline.basisClassId;
  return (
    <section
      className={styles.results}
      aria-label="Hypothetical simulation results"
    >
      <h2>Hypothetical simulation results</h2>
      <p className={styles.note}>
        {baseline.source.kind === "ledger" ? (
          <>
            Approved opening as of{" "}
            <time dateTime={baseline.source.asOf}>{baseline.source.asOf}</time>
            {" · "}Ledger revision <bdi>{baseline.source.revision}</bdi>
          </>
        ) : (
          "Hypothetical opening"
        )}
        {" · "}Reporting class <bdi>{basisName}</bdi>
      </p>
      <OwnershipTables ownership={ownership} />
      <FinancingResults result={result} />
      {waterfall && (
        <section className={styles.group}>
          <h3>Exit waterfall</h3>
          <p>
            Proceeds <bdi>{`${waterfall.proceeds} ${waterfall.currency}`}</bdi>
            {" · "}Unallocated{" "}
            <bdi>{`${waterfall.unallocated} ${waterfall.currency}`}</bdi>
            {" · "}Rounding residual{" "}
            <bdi>{`${waterfall.roundingResidual} ${waterfall.currency}`}</bdi>
          </p>
          <ResultTable
            caption="Exit payouts by class"
            columns={[
              "Class",
              "Treatment",
              "Preference paid",
              "Residual paid",
              "Payout",
            ]}
          >
            {waterfall.allocations.map((row) => (
              <tr key={row.classId}>
                <th scope="row">
                  <bdi>{row.classId}</bdi>
                </th>
                <td>{exitTreatment[row.treatment]}</td>
                <td>
                  <bdi>{`${row.preferencePaid} ${waterfall.currency}`}</bdi>
                </td>
                <td>
                  <bdi>{`${row.residualPaid} ${waterfall.currency}`}</bdi>
                </td>
                <td>
                  <Measure
                    display={`${row.payoutDisplay} ${waterfall.currency}`}
                    exact={`${row.exactPayout} ${waterfall.currency}`}
                  />
                </td>
              </tr>
            ))}
          </ResultTable>
          <p className={styles.note}>
            Payouts use outstanding stock and the confirmed class elections.
          </p>
        </section>
      )}
    </section>
  );
}
