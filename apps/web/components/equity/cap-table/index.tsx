import "server-only";

import type { CapTable } from "@opencharter/equity/server";
import styles from "./cap-table.module.css";
import { Instruments, ReportingIssues } from "./instruments";
import { NativeStock } from "./native-stock";
import { ReportingStock } from "./reporting-stock";
import { makeLabels } from "./table";

export function CapTableViews({ table }: { table: CapTable | null }) {
  if (table === null) {
    return <p className={styles.note}>Cap table unavailable.</p>;
  }
  const labels = makeLabels(
    table.stakeholders.map(({ id, legalName }) => ({ id, name: legalName })),
    table.stockClasses,
  );
  return (
    <section className={styles.views} aria-label="Cap table views">
      <p className={styles.note}>
        As of <time dateTime={table.asOf}>{table.asOf}</time>
      </p>
      <section className={styles.view}>
        <h2>Gross issued stock</h2>
        <p className={styles.note}>
          Historical issuances in shares at the time of issue. Each holding’s
          percentage uses the gross issued total for its stock class.
        </p>
        <NativeStock
          caption="Gross issued by holder"
          stock={table.issued}
          labels={labels}
          by="holder"
        />
        <NativeStock
          caption="Gross issued by class"
          stock={table.issued}
          labels={labels}
          by="class"
        />
      </section>
      <section className={styles.view}>
        <h2>Outstanding stock</h2>
        <p className={styles.note}>
          Current shares in each stock class. Each holding’s percentage uses the
          outstanding total for its stock class.
        </p>
        <NativeStock
          caption="Outstanding by holder"
          stock={table.outstanding}
          labels={labels}
          by="holder"
        />
        <NativeStock
          caption="Outstanding by class"
          stock={table.outstanding}
          labels={labels}
          by="class"
        />
      </section>
      <section className={styles.view}>
        <h2>As-converted stock</h2>
        <p className={styles.note}>
          Outstanding stock in the recorded reporting class. Percentages use the
          total as-converted share equivalents.
        </p>
        <ReportingIssues problems={table.asConverted.problems} />
        <ReportingStock
          caption="As-converted by holder"
          stock={table.asConverted}
          labels={labels}
          by="holder"
        />
        <ReportingStock
          caption="As-converted by class"
          stock={table.asConverted}
          labels={labels}
          by="class"
        />
      </section>
      <section className={styles.view}>
        <h2>Fully diluted equity</h2>
        <p className={styles.note}>
          Includes stock, awards, pending stock deliveries, known warrant rights
          and available plan reserves. Percentages use the total fully diluted
          share equivalents.
        </p>
        <ReportingIssues
          problems={table.fullyDiluted.problems}
          replayProblems={table.fullyDiluted.replayProblems}
        />
        <ReportingStock
          caption="Fully diluted by holder"
          stock={table.fullyDiluted}
          labels={labels}
          by="holder"
        />
        <ReportingStock
          caption="Fully diluted by class"
          stock={table.fullyDiluted}
          labels={labels}
          by="class"
        />
        <Instruments table={table} labels={labels} />
      </section>
    </section>
  );
}
