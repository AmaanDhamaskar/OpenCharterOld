import "server-only";

import { Identity } from "../../../../components/equity/cap-table/table";
import type {
  Grant,
  GrantAward,
  GrantEvidence,
  GrantStock,
} from "../../../../lib/equity/grants";
import { Shares, Sources } from "./sources";

function object(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function rows(value: unknown) {
  if (!Array.isArray(value)) return [];
  return (value as readonly unknown[]).flatMap((item) => {
    const row = object(item);
    return row ? [row] : [];
  });
}

function cliffDescriptions(terms: Grant["terms"]) {
  const installments = rows(terms?.vesting_conditions).flatMap((condition) => {
    const trigger = object(condition.trigger);
    const installment = object(trigger?.period)?.cliff_installment;
    return typeof installment === "number" && installment > 0
      ? [`Cliff at installment ${installment}`]
      : [];
  });
  const periods = rows(terms?.statements).flatMap((statement) => {
    const cliff = object(object(statement.schedule)?.cliff);
    return typeof cliff?.length === "number" &&
      typeof cliff.period_type === "string"
      ? [`Cliff after ${cliff.length} ${cliff.period_type.toLowerCase()}`]
      : [];
  });
  return [...installments, ...periods];
}

const eventNames = {
  TX_VESTING_ACCELERATION: "Vesting acceleration",
  TX_VESTING_EVENT: "Vesting event",
  TX_VESTING_START: "Vesting start",
};

function Schedule({
  grant,
  evidence,
}: {
  grant: Grant;
  evidence: GrantEvidence;
}) {
  const { scheduleSource, terms, events, stock } = grant;
  const materialized = rows(scheduleSource.vestings);
  const cliffs = cliffDescriptions(terms);
  const start = scheduleSource.vesting_start_date;
  return (
    <details>
      <summary className="w-fit cursor-pointer font-semibold">
        Vesting terms and events
      </summary>
      <div className="mt-2 grid gap-2">
        {typeof start === "string" && (
          <p>
            Vesting commencement <time dateTime={start}>{start}</time>
          </p>
        )}
        {cliffs.length > 0 && (
          <ul>
            {cliffs.map((cliff, index) => (
              <li key={index}>{cliff}</li>
            ))}
          </ul>
        )}
        {terms && (
          <>
            {typeof terms.name === "string" && (
              <p>
                <bdi>{terms.name}</bdi>
              </p>
            )}
            <Sources id={terms.id} evidence={evidence} />
          </>
        )}
        {materialized.length > 0 && (
          <div>
            <h5 className="font-semibold">Recorded vesting installments</h5>
            <ul>
              {materialized.map(({ date, amount }, index) => (
                <li key={index}>
                  <time dateTime={String(date)}>{String(date)}</time>
                  {" · "}
                  <bdi className="tabular-nums">{String(amount)}</bdi>
                </li>
              ))}
            </ul>
          </div>
        )}
        {stock?.schedule && stock.origin.kind === "direct_stock" && (
          <div>
            <h5 className="font-semibold">
              Calculated stock vesting installments
            </h5>
            <ul>
              {stock.schedule.tranches.map(({ date, quantity }, index) => (
                <li key={index}>
                  <time dateTime={date}>{date}</time>
                  {" · "}
                  <bdi className="tabular-nums">{quantity}</bdi>
                </li>
              ))}
            </ul>
          </div>
        )}
        {events.map((event) => (
          <div key={event.id}>
            <p>
              {eventNames[event.object_type as keyof typeof eventNames]}
              {" · "}
              <time dateTime={event.date}>{event.date}</time>
              {typeof event.quantity === "string" && (
                <>
                  {" · "}
                  <bdi className="tabular-nums">{event.quantity}</bdi>
                </>
              )}
            </p>
            <Sources id={event.id} evidence={evidence} />
          </div>
        ))}
        {!terms && materialized.length === 0 && events.length === 0 && (
          <p>No separate vesting terms or events are recorded.</p>
        )}
      </div>
    </details>
  );
}

function AwardBalance({
  position,
  expired,
}: {
  position: GrantAward;
  expired: boolean;
}) {
  const { award, vestedQuantity, unvestedQuantity, expiresOn } = position;
  return (
    <li className="grid gap-1">
      <p>
        <Identity
          label={{
            name: expired
              ? "Expired award balance"
              : "Outstanding award balance",
            id: award.issuance.security_id,
          }}
        />
      </p>
      {expiresOn && (
        <p>
          Expires <time dateTime={expiresOn}>{expiresOn}</time>
        </p>
      )}
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Shares label="Remaining shares" value={award.quantity} />
        <Shares label="Vested to date" value={vestedQuantity} />
        <Shares label="Unvested shares" value={unvestedQuantity} />
        {award.kind === "option" ? (
          <Shares
            label="Exercisable shares"
            value={position.exercisableQuantity}
          />
        ) : (
          <Shares
            label="Releasable shares"
            value={position.releasableQuantity}
          />
        )}
      </dl>
    </li>
  );
}

function StockBalance({ stock }: { stock: GrantStock }) {
  const balance = stock.beforeMovements;
  return balance.kind === "resolved" ? (
    <div>
      <p className="text-sm">
        Original stock vesting before subsequent stock movements
      </p>
      <dl className="grid gap-2 sm:grid-cols-2">
        <Shares label="Vested to date" value={balance.vestedQuantity} />
        <Shares label="Unvested shares" value={balance.unvestedQuantity} />
      </dl>
    </div>
  ) : (
    <p>Stock vesting is unresolved.</p>
  );
}

export function GrantList({
  grants,
  evidence,
  vestingAvailable,
}: {
  grants: readonly Grant[];
  evidence: GrantEvidence;
  vestingAvailable: boolean;
}) {
  if (grants.length === 0) return <p>No grants through this date.</p>;
  return (
    <ul className="grid gap-4">
      {grants.map((grant) => {
        const { issuance, stock } = grant;
        const kind = issuance.compensation_type ?? issuance.option_grant_type;
        const title =
          grant.kind === "stock"
            ? "Restricted stock"
            : kind === "RSU"
              ? "Restricted stock units"
              : "Option grant";
        return (
          <li
            key={issuance.id}
            className="grid min-w-0 gap-2 border-t border-outline-subtle pt-3"
          >
            <h4 className="font-semibold">
              <Identity
                label={{ name: grant.holderName, id: issuance.stakeholder_id }}
              />
            </h4>
            <p>
              <Identity label={{ name: title, id: issuance.security_id }} />
            </p>
            <p>
              Issued <time dateTime={issuance.date}>{issuance.date}</time>
              {" · "}
              <bdi className="tabular-nums">{String(issuance.quantity)}</bdi>{" "}
              shares
            </p>
            <Sources id={issuance.id} evidence={evidence} />
            {stock && stock.origin.trigger.id !== issuance.id && (
              <Sources id={stock.origin.trigger.id} evidence={evidence} />
            )}
            {stock && <StockBalance stock={stock} />}
            {vestingAvailable && grant.kind === "compensation" && (
              <ul className="grid gap-3">
                {grant.outstanding.map((position) => (
                  <AwardBalance
                    key={position.award.issuance.id}
                    position={position}
                    expired={false}
                  />
                ))}
                {grant.expired.map((position) => (
                  <AwardBalance
                    key={position.award.issuance.id}
                    position={position}
                    expired
                  />
                ))}
                {grant.expired.length === 0 &&
                  grant.outstanding.length === 0 && (
                    <li>No remaining award balance through this date.</li>
                  )}
              </ul>
            )}
            {grant.pending.map(({ movement }) => (
              <div key={movement.transaction.id}>
                <p>
                  Pending stock settlement · <bdi>{movement.quantity}</bdi>{" "}
                  shares
                </p>
                <Sources id={movement.transaction.id} evidence={evidence} />
              </div>
            ))}
            {grant.followUps.map(({ code, nextStep, sourceIds }) => (
              <div key={code} className="grid gap-1">
                <p className="font-semibold">
                  {code === "grant_409a_review"
                    ? "Grant valuation needs review"
                    : "Restricted stock follow-up"}
                </p>
                <p>{nextStep}</p>
                {sourceIds
                  .filter((id) => id !== issuance.id)
                  .map((id) => (
                    <Sources key={id} id={id} evidence={evidence} />
                  ))}
              </div>
            ))}
            <Schedule grant={grant} evidence={evidence} />
          </li>
        );
      })}
    </ul>
  );
}
