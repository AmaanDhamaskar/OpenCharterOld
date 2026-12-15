import "server-only";

import type { SimulationResult } from "@opencharter/equity/server";
import type { ReactNode } from "react";
import styles from "./simulation-results.module.css";
import { Measure, ResultTable } from "./table";

type Ownership = SimulationResult["ownership"];
type Row = Ownership["holders"][number];

export function positionName(row: Row) {
  return row.after.label ?? row.before.label ?? row.id;
}

function Position({ position }: { position: Row["before"] }) {
  return (
    <>
      <Measure display={position.display.shares} />
      <span className={styles.secondary}>
        <Measure
          display={position.display.percentage}
          exact={
            position.percentage === null ? undefined : `${position.percentage}%`
          }
        />
      </span>
    </>
  );
}

function OwnershipRow({ row, name }: { row: Row; name?: ReactNode }) {
  const { id, before, after, display, percentagePointChange } = row;
  const label = positionName(row);
  return (
    <tr>
      <th scope="row">
        {name ?? <bdi>{label}</bdi>}
        {!name && label !== id && <bdi className={styles.secondary}>{id}</bdi>}
      </th>
      <td>
        <Position position={before} />
      </td>
      <td>
        <Position position={after} />
      </td>
      <td>
        <Measure display={display.shareChange} />
        <span className={styles.secondary}>
          <Measure
            display={display.percentagePointChange}
            exact={
              percentagePointChange === null
                ? undefined
                : `${percentagePointChange} pp`
            }
          />
        </span>
      </td>
    </tr>
  );
}

export function OwnershipTables({ result }: { result: SimulationResult }) {
  const { ownership, financing, pool } = result;
  const { before, after, holders, classes, availablePool } = ownership;
  const poolClassId = after.availablePool.classId;
  const poolClass = classes.find(({ id }) => id === poolClassId);
  const totals = (
    <tr>
      <th scope="row">Fully diluted total</th>
      <td>
        <bdi>{before.fullyDilutedShares}</bdi>
      </td>
      <td>
        <bdi>{after.fullyDilutedShares}</bdi>
      </td>
      <td>
        {financing.issuances.map(({ source, shares }) => {
          if (source.kind === "cash") {
            return (
              <span className={styles.secondary} key="cash">
                Cash shares issued <bdi>{shares}</bdi>
              </span>
            );
          }
          return (
            <span
              className={styles.secondary}
              key={`${source.kind}:${source.id}`}
            >
              {source.kind === "safe" ? "SAFE" : "Note"} conversion{" "}
              <bdi>{source.id}</bdi> issued <bdi>{shares}</bdi> shares
            </span>
          );
        })}
        <span className={styles.secondary}>
          Pool shares added <bdi>{pool.increaseShares}</bdi>
        </span>
      </td>
    </tr>
  );
  return (
    <>
      <p className={styles.note}>
        Ownership uses fully diluted share equivalents. Each percentage uses its
        column’s fully diluted total. Changes in ownership use percentage points
        (pp).
      </p>
      <ResultTable
        caption="Ownership by holder"
        columns={["Holder", "Before", "After", "Change"]}
        footer={totals}
      >
        {holders.map((row) => (
          <OwnershipRow key={row.id} row={row} />
        ))}
        <OwnershipRow
          row={availablePool}
          name={
            <>
              Available option pool
              <bdi className={styles.secondary}>
                {poolClass ? positionName(poolClass) : poolClassId}
              </bdi>
            </>
          }
        />
      </ResultTable>
      <ResultTable
        caption="Ownership by class"
        columns={["Class", "Before", "After", "Change"]}
        footer={totals}
      >
        {classes.map((row) => (
          <OwnershipRow key={row.id} row={row} />
        ))}
      </ResultTable>
    </>
  );
}
