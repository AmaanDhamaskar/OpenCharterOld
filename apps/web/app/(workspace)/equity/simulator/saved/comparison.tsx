import "server-only";

import {
  Measure,
  ResultTable,
} from "../../../../../components/equity/simulation-results/table";
import type { replayPrivateScenarios } from "../../../../../lib/equity/private-scenario-reader";

type Comparison = NonNullable<
  Awaited<ReturnType<typeof replayPrivateScenarios>>["comparison"]
>;
type Row = Comparison["holders"][number];

function Position({ value }: { value: Row["before"] }) {
  if (!value.present) return "Absent";
  return (
    <>
      <Measure display={value.display.shares} />
      <div>
        <Measure
          display={value.display.percentage}
          exact={value.percentage === null ? undefined : `${value.percentage}%`}
        />
      </div>
    </>
  );
}

function Difference({ row, pool }: { row: Row; pool?: boolean }) {
  const { id, before, after, display, percentagePointChange } = row;
  const label = after.label ?? before.label;
  const presence = !before.present
    ? "Added"
    : !after.present
      ? "Removed"
      : undefined;

  return (
    <tr>
      <th scope="row">
        {pool && <div>Available option pool</div>}
        {label && label !== id && (
          <div>
            <bdi>{label}</bdi>
          </div>
        )}
        <bdi>{id}</bdi>
        {presence && <div>{presence}</div>}
      </th>
      <td>
        <Position value={before} />
      </td>
      <td>
        <Position value={after} />
      </td>
      <td>
        <Measure display={display.shareChange} />
        <div>
          <Measure
            display={display.percentagePointChange}
            exact={
              percentagePointChange === null
                ? undefined
                : `${percentagePointChange} pp`
            }
          />
        </div>
      </td>
    </tr>
  );
}

export function ScenarioComparison({
  comparison,
  names,
}: {
  comparison: Comparison;
  names: [string, string];
}) {
  return (
    <section
      aria-label="Exact closing ownership differences"
      className="grid min-w-0 gap-3"
    >
      <h2 className="font-semibold">Exact closing ownership differences</h2>
      <p className="break-words">
        First scenario <bdi>{names[0]}</bdi> · Second scenario{" "}
        <bdi>{names[1]}</bdi>
      </p>
      <p className="text-text-secondary">
        Each change is the second value minus the first. Percentages use each
        scenario’s fully diluted shares. Changes in ownership use percentage
        points (pp).
      </p>
      <ResultTable
        caption="Closing differences by holder"
        columns={["Holder", "First scenario", "Second scenario", "Change"]}
      >
        {comparison.holders.map((row) => (
          <Difference key={row.id} row={row} />
        ))}
        <Difference row={comparison.availablePool} pool />
      </ResultTable>
      <ResultTable
        caption="Closing differences by class"
        columns={["Class", "First scenario", "Second scenario", "Change"]}
      >
        {comparison.classes.map((row) => (
          <Difference key={row.id} row={row} />
        ))}
      </ResultTable>
    </section>
  );
}
