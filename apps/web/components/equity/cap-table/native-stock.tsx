import type { CapTable } from "@opencharter/equity/server";
import styles from "./cap-table.module.css";
import { Identity, Percentage, ScrollTable, type Labels } from "./table";

export function NativeStock({
  caption,
  stock,
  labels,
  by,
}: {
  caption: string;
  stock: CapTable["issued"];
  labels: Labels;
  by: "holder" | "class";
}) {
  const byHolder = by === "holder";
  const groups = byHolder ? stock.byHolder : stock.byClass;

  return (
    <ScrollTable caption={caption}>
      <thead>
        <tr>
          <th scope="col" className={styles.frozen}>
            {byHolder ? "Holder" : "Stock class"}
          </th>
          <th scope="col">{byHolder ? "Stock class" : "Holder"}</th>
          <th scope="col" className={styles.number}>
            Shares
          </th>
          <th scope="col" className={styles.number}>
            % of class shares
          </th>
        </tr>
      </thead>
      {groups.length === 0 && (
        <tbody>
          <tr>
            <td colSpan={4}>No stock recorded as of this date.</td>
          </tr>
        </tbody>
      )}
      {groups.map((group) => (
        <tbody key={group.id}>
          <tr className={styles.subtotal}>
            <th
              scope="rowgroup"
              rowSpan={group.holdings.length + 1}
              className={styles.frozen}
            >
              <Identity
                label={
                  byHolder
                    ? labels.holder(group.id)
                    : labels.stockClass(group.id)
                }
              />
            </th>
            <th scope="row">Subtotal</th>
            <td className={styles.number}>{group.shares}</td>
            <td className={styles.number}>
              {"percentageProblem" in group && group.percentageProblem
                ? "Unavailable"
                : "—"}
            </td>
          </tr>
          {group.holdings.map((holding) => (
            <tr key={byHolder ? holding.stockClassId : holding.holderId}>
              <th scope="row">
                <Identity
                  label={
                    byHolder
                      ? labels.stockClass(holding.stockClassId)
                      : labels.holder(holding.holderId)
                  }
                />
              </th>
              <td className={styles.number}>{holding.shares}</td>
              <td className={styles.number}>
                <Percentage value={holding.percentageOfClass} />
              </td>
            </tr>
          ))}
        </tbody>
      ))}
      <tfoot>
        <tr>
          <th scope="row" className={styles.frozen}>
            Total
          </th>
          <td>Across classes</td>
          <td className={styles.number}>{stock.totalShares}</td>
          <td className={styles.number}>—</td>
        </tr>
      </tfoot>
    </ScrollTable>
  );
}
