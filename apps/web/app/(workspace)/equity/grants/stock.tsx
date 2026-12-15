import "server-only";

import { Identity } from "../../../../components/equity/cap-table/table";
import type {
  CurrentGrantStock,
  GrantEvidence,
} from "../../../../lib/equity/grants";
import { Shares, Sources } from "./sources";

const sourceNames: Partial<
  Record<CurrentGrantStock["sources"][number]["type"], string>
> = {
  TX_STOCK_ISSUANCE: "Stock issuance",
  TX_STOCK_CLASS_SPLIT: "Stock split",
  TX_STOCK_CONSOLIDATION: "Stock consolidation",
  TX_STOCK_CANCELLATION: "Stock cancellation",
  TX_STOCK_CONVERSION: "Stock conversion",
  TX_STOCK_REISSUANCE: "Stock reissuance",
  TX_STOCK_REPURCHASE: "Stock repurchase",
  TX_STOCK_TRANSFER: "Stock transfer",
  TX_VESTING_ACCELERATION: "Vesting acceleration",
};

const vestingReasons = {
  missing_schedule: "The stock vesting schedule is unavailable.",
  competing_schedule: "The successor has a competing vesting schedule.",
  unallocated_movement: "The movement lacks a vesting allocation.",
  unallocated_conversion: "The conversion lacks a vesting allocation.",
  unsupported_acceleration_basis:
    "The acceleration cannot be reconciled with the share basis.",
};

function StockOrigins({
  allocation,
}: {
  allocation: CurrentGrantStock["originAllocation"];
}) {
  const resolved = allocation.kind === "resolved";
  const ids = resolved
    ? allocation.originSecurityIds
    : allocation.possibleSecurityIds;
  const name = resolved ? "Original grant" : "Possible original grant";
  return (
    <div>
      {!resolved && <p>Origin allocation unresolved.</p>}
      {ids.map((id) => (
        <p key={id}>
          <Identity label={{ name, id }} />
        </p>
      ))}
      {resolved
        ? allocation.includesUntrackedStock && (
            <p>Includes stock without tracked grant origin.</p>
          )
        : allocation.mayIncludeUntrackedStock && (
            <p>May include stock without tracked grant origin.</p>
          )}
    </div>
  );
}

export function CurrentStockPositions({
  asOf,
  positions,
  evidence,
}: {
  asOf: string;
  positions: readonly CurrentGrantStock[];
  evidence: GrantEvidence;
}) {
  return (
    <section aria-labelledby="current-restricted-stock" className="grid gap-3">
      <h3 id="current-restricted-stock" className="text-lg font-semibold">
        Current restricted stock positions
      </h3>
      <p>
        As of <time dateTime={asOf}>{asOf}</time>
      </p>
      {positions.length === 0 ? (
        <p>No current restricted stock positions through this date.</p>
      ) : (
        <ul className="grid gap-3">
          {positions.map(
            ({ position, holderName, originAllocation, vesting, sources }) => (
              <li
                key={position.securityId}
                className="grid min-w-0 gap-2 border-t border-outline-subtle pt-3"
              >
                <h4 className="font-semibold">
                  <Identity
                    label={{ name: "Stock position", id: position.securityId }}
                  />
                </h4>
                <p>
                  Position holder{" · "}
                  <Identity
                    label={{ name: holderName, id: position.stakeholderId }}
                  />
                </p>
                <dl className="grid gap-2 sm:grid-cols-3">
                  <Shares
                    label="Outstanding shares"
                    value={position.quantity}
                  />
                  {vesting.kind === "resolved" && (
                    <>
                      <Shares
                        label="Vested to date"
                        value={vesting.vestedQuantity}
                      />
                      <Shares
                        label="Unvested shares"
                        value={vesting.unvestedQuantity}
                      />
                    </>
                  )}
                </dl>
                {vesting.kind === "unresolved" && (
                  <p>Vesting unresolved. {vestingReasons[vesting.reason]}</p>
                )}
                <StockOrigins allocation={originAllocation} />
                {sources.map(({ id, date, type }) => (
                  <div key={id}>
                    <p>
                      {sourceNames[type] ?? "Vesting evidence"} on{" "}
                      <time dateTime={date}>{date}</time>
                    </p>
                    <Sources id={id} evidence={evidence} />
                  </div>
                ))}
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}
