import "server-only";

import type { Grant } from "../../../../lib/equity/grants";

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

function scheduleDescriptions(terms: Grant["terms"] | null) {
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

export function VestingTerms({
  source,
  terms,
  commencementPending,
}: {
  source: Readonly<Record<string, unknown>>;
  terms: Grant["terms"] | null;
  commencementPending: boolean;
}) {
  const descriptions = scheduleDescriptions(terms);
  const start = source.vesting_start_date;
  return (
    <>
      {commencementPending ? (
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
      {typeof terms?.name === "string" && (
        <p>
          <bdi>{terms.name}</bdi>
        </p>
      )}
    </>
  );
}

type DatedInstallment = { date: string; quantity: string };

export function CalculatedVestingInstallments({
  installments,
  expiresOn,
  stock = false,
  unit,
  heading: Heading = "h5",
}: {
  installments: readonly DatedInstallment[] | null | undefined;
  expiresOn: string | undefined;
  stock?: boolean;
  unit?: string;
  heading?: "h4" | "h5";
}) {
  if (installments === null)
    return <p>Calculated award vesting installments are unavailable.</p>;
  if (!installments?.length) return null;
  return (
    <div>
      <Heading className="font-semibold">
        {stock
          ? "Calculated stock vesting installments"
          : "Original award vesting schedule"}
      </Heading>
      <ul>
        {installments.map(({ date, quantity }, index) => (
          <li key={index}>
            <time dateTime={date}>{date}</time>
            {" · "}
            <bdi className="tabular-nums">{quantity}</bdi>
            {unit && (quantity === "1" ? ` ${unit}` : ` ${unit}s`)}
            {expiresOn && date > expiresOn && (
              <span> · After award expiry</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function recordedVestingInstallments(
  source: Readonly<Record<string, unknown>>,
) {
  return rows(source.vestings);
}

export function RecordedVestingInstallments({
  installments,
  expiresOn,
  heading: Heading = "h5",
}: {
  installments: ReturnType<typeof recordedVestingInstallments>;
  expiresOn: string | undefined;
  heading?: "h4" | "h5";
}) {
  if (installments.length === 0) return null;
  return (
    <div>
      <Heading className="font-semibold">Recorded vesting installments</Heading>
      <ul>
        {installments.map(({ date, amount }, index) => (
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
  );
}
