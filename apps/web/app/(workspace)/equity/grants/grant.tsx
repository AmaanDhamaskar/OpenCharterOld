import "server-only";

import Link from "next/link";
import { Identity } from "../../../../components/equity/cap-table/table";
import { isOriginalGrantType } from "../../../../lib/equity/grant-packet";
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

function cadence(unit: unknown, length: unknown, count: unknown) {
  if (
    typeof unit !== "string" ||
    typeof length !== "number" ||
    typeof count !== "number"
  )
    return undefined;
  const period = unit.toLowerCase();
  const installment = count === 1 ? "installment" : "installments";
  return `${count} ${installment} at ${length}-${period.replace(/s$/u, "")} intervals`;
}

function scheduleDescriptions(terms: Grant["terms"]) {
  const conditions = rows(terms?.vesting_conditions).flatMap((condition) => {
    const period = object(object(condition.trigger)?.period);
    const installment = period?.cliff_installment;
    return [
      cadence(period?.type, period?.length, period?.occurrences),
      typeof installment === "number" && installment >= 2
        ? `Cliff at installment ${installment}`
        : undefined,
    ];
  });
  const statements = rows(terms?.statements).flatMap((statement) => {
    const schedule = object(statement.schedule);
    const cliff = object(schedule?.cliff);
    return [
      cadence(schedule?.period_type, schedule?.period, schedule?.occurrences),
      typeof cliff?.length === "number" && typeof cliff.period_type === "string"
        ? `Cliff after ${cliff.length} ${cliff.period_type.toLowerCase()}`
        : undefined,
    ];
  });
  return [...conditions, ...statements].filter(
    (description) => description !== undefined,
  );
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
  const { scheduleSource, terms, events, stock, awardInstallments, expiresOn } =
    grant;
  const materialized = rows(scheduleSource.vestings);
  const installments =
    awardInstallments ??
    (stock?.origin.kind === "direct_stock"
      ? stock.schedule?.tranches
      : undefined);
  const descriptions = scheduleDescriptions(terms);
  const start = scheduleSource.vesting_start_date;
  return (
    <details>
      <summary className="w-fit cursor-pointer font-semibold">
        Vesting terms and events
      </summary>
      <div className="mt-2 grid gap-2">
        {grant.commencementPending ? (
          <p>Vesting commencement date pending.</p>
        ) : (
          typeof start === "string" && (
            <p>
              Vesting commencement <time dateTime={start}>{start}</time>
            </p>
          )
        )}
        {descriptions.length > 0 && (
          <ul>
            {descriptions.map((description, index) => (
              <li key={index}>{description}</li>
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
                  {expiresOn && String(date) > expiresOn && (
                    <span> · After award expiry</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {awardInstallments === null && (
          <p>Calculated award vesting installments are unavailable.</p>
        )}
        {installments && installments.length > 0 && (
          <div>
            <h5 className="font-semibold">
              {awardInstallments
                ? "Original award vesting schedule"
                : "Calculated stock vesting installments"}
            </h5>
            <ul>
              {installments.map(({ date, quantity }, index) => (
                <li key={index}>
                  <time dateTime={date}>{date}</time>
                  {" · "}
                  <bdi className="tabular-nums">{quantity}</bdi>
                  {expiresOn && date > expiresOn && (
                    <span> · After award expiry</span>
                  )}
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
  evidence,
}: {
  position: GrantAward;
  expired: boolean;
  evidence: GrantEvidence;
}) {
  const {
    award,
    holderName,
    vestedQuantity,
    unvestedQuantity,
    expiresOn,
    parent,
  } = position;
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
      <p>
        Position holder{" · "}
        <Identity
          label={{ name: holderName, id: award.issuance.stakeholder_id }}
        />
      </p>
      {expiresOn && (
        <p>
          {expired ? "Expired" : "Expires"}{" "}
          <time dateTime={expiresOn}>{expiresOn}</time>
        </p>
      )}
      {parent && (
        <div>
          <p>
            {parent.object_type.endsWith("_TRANSFER")
              ? "Transfer on"
              : "Cancellation on"}{" "}
            <time dateTime={parent.date}>{parent.date}</time>
          </p>
          <Sources id={parent.id} evidence={evidence} />
        </div>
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
  canReviewPacket,
}: {
  grants: readonly Grant[];
  evidence: GrantEvidence;
  vestingAvailable: boolean;
  canReviewPacket: boolean;
}) {
  if (grants.length === 0) return <p>No grants through this date.</p>;
  return (
    <ul className="grid gap-4">
      {grants.map((grant) => {
        const { issuance, stock } = grant;
        const rowId = evidence.get(issuance.id)?.transaction_row_id;
        const kind = issuance.compensation_type ?? issuance.option_grant_type;
        const hasPosition =
          grant.expired.length > 0 || grant.outstanding.length > 0;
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
              Original grantee{" · "}
              <Identity
                label={{
                  name: grant.originalGranteeName,
                  id: issuance.stakeholder_id,
                }}
              />
            </h4>
            <p>
              <Identity label={{ name: title, id: issuance.security_id }} />
            </p>
            <p>
              Issued <time dateTime={issuance.date}>{issuance.date}</time>
              {" · "}
              <bdi className="tabular-nums">{String(issuance.quantity)}</bdi>
              {" shares"}
            </p>
            <Sources id={issuance.id} evidence={evidence} />
            {canReviewPacket &&
              rowId &&
              isOriginalGrantType(issuance) &&
              (!stock || stock.origin.kind === "direct_stock") && (
                <Link
                  href={`/equity/grants/packet/${rowId}`}
                  prefetch={false}
                  className="w-fit text-accent underline underline-offset-2"
                >
                  Review grant packet
                </Link>
              )}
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
                    evidence={evidence}
                  />
                ))}
                {grant.expired.map((position) => (
                  <AwardBalance
                    key={position.award.issuance.id}
                    position={position}
                    expired
                    evidence={evidence}
                  />
                ))}
                {!hasPosition && (
                  <li>No remaining award balance through this date.</li>
                )}
              </ul>
            )}
            {grant.pending.map(
              ({
                transactionId,
                holderId,
                holderName,
                quantity,
                settlesOn,
              }) => (
                <div key={transactionId}>
                  <p>
                    Pending stock settlement · <bdi>{quantity}</bdi> shares
                  </p>
                  <p>
                    Settlement holder{" · "}
                    <Identity label={{ name: holderName, id: holderId }} />
                  </p>
                  <p>
                    Settlement date{" "}
                    <time dateTime={settlesOn}>{settlesOn}</time>
                  </p>
                  <Sources id={transactionId} evidence={evidence} />
                </div>
              ),
            )}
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
