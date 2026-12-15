import type { ReactNode } from "react";
import type { readHolderProjection } from "../../lib/equity/holder-projection";

type Positions = Awaited<ReturnType<typeof readHolderProjection>>;

function PositionTable({
  rows,
  title,
  columns,
}: {
  rows: readonly (readonly ReactNode[])[];
  title: string;
  columns: readonly string[];
}) {
  if (rows.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">{title}</h3>
      <div
        aria-label={title}
        className="overflow-x-auto rounded-md border border-outline-subtle focus-visible:outline-2"
        role="region"
        tabIndex={0}
      >
        <table
          aria-label={title}
          className="w-full text-left text-sm tabular-nums"
        >
          <thead className="bg-surface-sunken">
            <tr>
              {columns.map((column) => (
                <th
                  className="px-3 py-2 whitespace-nowrap"
                  key={column}
                  scope="col"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr className="border-t border-outline-subtle" key={index}>
                {row.map((cell, column) => (
                  <td
                    className="px-3 py-2 [overflow-wrap:anywhere]"
                    key={columns[column]}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function HolderPositions({ positions }: { positions: Positions }) {
  const { asOf, stock, awards, pendingDeliveries, warrants, convertibles } =
    positions;
  const hasPositions = [
    stock,
    awards,
    pendingDeliveries,
    warrants,
    convertibles,
  ].some((group) => group.length > 0);

  return (
    <section aria-labelledby="positions-heading" className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold" id="positions-heading">
          Holdings and vesting
        </h2>
        <p className="text-text-secondary">
          As of <time dateTime={asOf}>{asOf}</time> (UTC)
        </p>
      </div>
      {!hasPositions && (
        <p>You have no outstanding positions as of this date.</p>
      )}
      <PositionTable
        title="Stock"
        columns={["Stock class", "Shares", "Vested", "Unvested"]}
        rows={stock.map(({ stockClassId, shares, vesting }) => [
          stockClassId,
          shares,
          vesting?.kind === "resolved"
            ? vesting.vestedQuantity
            : vesting
              ? "Unresolved"
              : "No tracked schedule",
          vesting?.kind === "resolved" ? vesting.unvestedQuantity : "—",
        ])}
      />
      <PositionTable
        title="Outstanding grants"
        columns={[
          "Award",
          "Stock class",
          "Outstanding",
          "Vested",
          "Unvested",
          "Stopped",
          "Exercisable",
          "Releasable",
          "Expires",
        ]}
        rows={awards.map((award) => [
          award.kind === "option" ? "Option" : "RSU",
          award.stockClassId ?? "—",
          award.shares,
          award.vestedQuantity,
          award.unvestedQuantity,
          award.stoppedQuantity,
          award.exercisableQuantity,
          award.releasableQuantity,
          award.expiresOn ?? "—",
        ])}
      />
      <PositionTable
        title="Pending deliveries"
        columns={["Stock class", "Shares", "Settlement date"]}
        rows={pendingDeliveries.map(({ stockClassId, shares, settlesOn }) => [
          stockClassId ?? "—",
          shares,
          settlesOn,
        ])}
      />
      <PositionTable
        title="Warrants"
        columns={["Stock class", "Shares"]}
        rows={warrants.map(({ stockClassId, shares }) => [
          stockClassId ?? "—",
          shares ?? "—",
        ])}
      />
      <PositionTable
        title="Convertible securities"
        columns={["Principal", "Currency"]}
        rows={convertibles.map(({ principal }) => [
          principal.amount,
          principal.currency,
        ])}
      />
    </section>
  );
}
