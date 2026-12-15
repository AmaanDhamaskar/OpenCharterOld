import type { CapTable } from "@opencharter/equity/server";
import styles from "./cap-table.module.css";
import { Identity, Percentage, ScrollTable, type Labels } from "./table";

function Equivalents({
  value,
  basisClassId,
  labels,
}: {
  value: string;
  basisClassId: string | null;
  labels: Labels;
}) {
  return (
    <>
      <bdi>{value}</bdi>
      {basisClassId !== null && (
        <span className={styles.unit}>
          <Identity
            label={labels.stockClass(basisClassId)}
            suffix=" equivalents"
          />
        </span>
      )}
    </>
  );
}

export function ReportingStock({
  caption,
  stock,
  labels,
  by,
}: {
  caption: string;
  stock: CapTable["asConverted"];
  labels: Labels;
  by: "holder" | "class";
}) {
  const byHolder = by === "holder";
  const groups = byHolder ? stock.byHolder : stock.byClass;
  const { total, knownTotal } = stock;
  return (
    <ScrollTable caption={caption}>
      <thead>
        <tr>
          <th scope="col" className={styles.frozen}>
            {byHolder ? "Holder" : "Source stock class"}
          </th>
          <th scope="col" className={styles.number}>
            {total.kind === "complete"
              ? "Share equivalents"
              : "Known share equivalents"}
          </th>
          <th scope="col" className={styles.number}>
            % of view total
          </th>
        </tr>
      </thead>
      <tbody>
        {groups.length === 0 && (
          <tr>
            <td colSpan={3}>No positions recorded as of this date.</td>
          </tr>
        )}
        {groups.map((group) => (
          <tr key={group.id === null ? "unallocated" : `record:${group.id}`}>
            <th scope="row" className={styles.frozen}>
              <Identity
                label={
                  byHolder
                    ? labels.holder(group.id)
                    : labels.stockClass(group.id)
                }
              />
            </th>
            <td className={styles.number}>
              {group.knownTotal.kind === "complete" ? (
                <Equivalents
                  value={group.knownTotal.equivalent}
                  basisClassId={group.knownTotal.basisClassId}
                  labels={labels}
                />
              ) : group.knownTotal.kind === "empty" ? (
                "None"
              ) : (
                <>
                  <div className={styles.note}>Subtotal unavailable</div>
                  {group.entries.map(({ id, reportingQuantity }) =>
                    reportingQuantity?.kind === "known" ? (
                      <div key={id}>
                        <Equivalents
                          value={reportingQuantity.equivalent}
                          basisClassId={reportingQuantity.basisClassId}
                          labels={labels}
                        />
                      </div>
                    ) : null,
                  )}
                </>
              )}
            </td>
            <td className={styles.number}>
              <Percentage value={group.percentage} />
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" className={styles.frozen}>
            Total
          </th>
          <td className={styles.number}>
            {total.kind === "complete" ? (
              <Equivalents
                value={total.equivalent}
                basisClassId={total.basisClassId}
                labels={labels}
              />
            ) : (
              "Unavailable"
            )}
          </td>
          <td className={styles.number}>—</td>
        </tr>
        {total.kind === "unavailable" && knownTotal.kind === "complete" && (
          <tr>
            <th scope="row" className={styles.frozen}>
              Known subtotal
            </th>
            <td className={styles.number}>
              <Equivalents
                value={knownTotal.equivalent}
                basisClassId={knownTotal.basisClassId}
                labels={labels}
              />
            </td>
            <td className={styles.number}>—</td>
          </tr>
        )}
      </tfoot>
    </ScrollTable>
  );
}
