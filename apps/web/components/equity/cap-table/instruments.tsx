import type { CapTable } from "@opencharter/equity/server";
import styles from "./cap-table.module.css";
import { Identity, ScrollTable, type Labels } from "./table";

type Entry = CapTable["fullyDiluted"]["entries"][number];
type ReportingProblem = CapTable["fullyDiluted"]["problems"][number];

const reportingReasons = {
  "ambiguous-adjustment": "Conflicting conversion adjustments",
  "ambiguous-right": "Conflicting conversion rights",
  "ambiguous-target": "More than one conversion target",
  "incompatible-bases": "More than one reporting class",
  "invalid-quantity": "Invalid share quantity",
  "missing-quantity": "Missing share quantity",
  "no-explicit-right": "No recorded conversion right",
  "numeric-limit": "Calculation exceeds the supported precision",
  "overdrawn-reserve": "Overdrawn plan reserve",
  "reported-quantity": "Reported quantity without a confirmed share count",
  "source-unavailable": "Source class unavailable",
  "target-not-common": "Conversion target is a non-common class",
  "target-unavailable": "Conversion target unavailable",
  "target-unspecified": "Conversion target unspecified",
  "unavailable-replay": "A supporting ledger calculation is unavailable",
  "unresolved-source-class": "Unresolved source stock class",
} satisfies Record<ReportingProblem, string>;

const entryLabels = {
  stock: "Stock",
  award: "Equity award",
  "pending-delivery": "Pending stock delivery",
  warrant: "Warrant",
  "available-reserve": "Available plan reserve",
} satisfies Record<Entry["kind"], string>;

const replayLabels = {
  awardVesting: "Award vesting",
  plans: "Equity plans",
  warrants: "Warrants",
} satisfies Record<
  CapTable["fullyDiluted"]["replayProblems"][number]["stage"],
  string
>;

export function ReportingIssues({
  problems,
  replayProblems = [],
}: {
  problems: readonly ReportingProblem[];
  replayProblems?: CapTable["fullyDiluted"]["replayProblems"];
}) {
  if (problems.length === 0) return null;
  return (
    <>
      <p className={styles.note}>
        The complete total and ownership percentages are unavailable.
      </p>
      <ul className={styles.issues}>
        {problems.map((problem) => (
          <li key={problem}>{reportingReasons[problem]}</li>
        ))}
        {replayProblems.map(({ stage }) => (
          <li key={stage}>{replayLabels[stage]} is unavailable.</li>
        ))}
      </ul>
    </>
  );
}

function NativeQuantity({ entry }: { entry: Entry }) {
  if (entry.shares !== null) return <bdi>{entry.shares}</bdi>;
  if (entry.kind === "warrant" && entry.warrantQuantity.kind === "reported") {
    return (
      <>
        Unknown (reported quantity <bdi>{entry.warrantQuantity.decimal}</bdi>)
      </>
    );
  }
  return <>Unknown</>;
}

export function Instruments({
  table,
  labels,
}: {
  table: CapTable;
  labels: Labels;
}) {
  const details = table.fullyDiluted.entries.filter(
    (entry) => entry.kind === "available-reserve" || entry.problems.length > 0,
  );
  const unpriced = table.unpricedInstruments;

  return (
    <>
      {details.length > 0 && (
        <ScrollTable caption="Plan reserves and unresolved positions">
          <thead>
            <tr>
              <th scope="col" className={styles.frozen}>
                Position
              </th>
              <th scope="col">Holder</th>
              <th scope="col">Stock class</th>
              <th scope="col" className={styles.number}>
                Native shares
              </th>
              <th scope="col">Reporting issue</th>
            </tr>
          </thead>
          <tbody>
            {details.map((entry) => (
              <tr key={entry.id}>
                <th scope="row" className={styles.frozen}>
                  <Identity
                    label={{
                      name: entryLabels[entry.kind],
                      id:
                        entry.kind === "available-reserve"
                          ? entry.id
                          : entry.securityId,
                    }}
                  />
                </th>
                <td>
                  <Identity label={labels.holder(entry.holderId)} />
                </td>
                <td>
                  <Identity label={labels.stockClass(entry.stockClassId)} />
                </td>
                <td className={styles.number}>
                  <NativeQuantity entry={entry} />
                </td>
                <td>
                  {entry.problems.length > 0
                    ? entry.problems
                        .map((problem) => reportingReasons[problem])
                        .join(". ")
                    : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
      {unpriced.length > 0 && (
        <ScrollTable caption="Unpriced convertibles excluded from share totals">
          <thead>
            <tr>
              <th scope="col" className={styles.frozen}>
                Instrument
              </th>
              <th scope="col">Holder</th>
              <th scope="col" className={styles.number}>
                Outstanding principal
              </th>
            </tr>
          </thead>
          <tbody>
            {unpriced.map(
              ({ securityId, holderId, instrumentType, principal }) => (
                <tr key={securityId}>
                  <th scope="row" className={styles.frozen}>
                    <Identity
                      label={{
                        name: instrumentType ?? "Convertible",
                        id: securityId,
                      }}
                    />
                  </th>
                  <td>
                    <Identity label={labels.holder(holderId)} />
                  </td>
                  <td className={styles.number}>
                    <bdi>
                      {principal.amount} {principal.currency}
                    </bdi>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </ScrollTable>
      )}
    </>
  );
}
