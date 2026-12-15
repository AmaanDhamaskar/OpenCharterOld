import { effectiveDate } from "./ocf/object-relationships.ts";
import type { buildOcfIndex } from "./ocf/reference-index.ts";
import { compareText } from "./ocf/replay-order.ts";
import { textField, textList } from "./ocf/relationship-types.ts";
import type { OcfIssuance } from "./ocf/relationship-types.ts";

type Snapshot = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];

type Valuation = Readonly<{
  valuationId: string;
  effectiveDate: string;
  boardApprovalDate: string | undefined;
}>;

type Evidence = Valuation &
  Readonly<{
    sameEffectiveDateCount: number;
  }>;

type ClassEvidence =
  | { stockClassId: string; classSourceId: string }
  | {
      stockClassId?: undefined;
      classSourceId?: string;
      reason: "unknown-grant-class" | "ambiguous-plan-class";
    };

type ValuationResult =
  | { status: "current"; reason: "dated-board-approval"; evidence: Evidence }
  | { status: "stale"; reason: "outside-lookback"; evidence: Evidence }
  | { status: "missing"; reason: "no-effective-class-409a"; evidence?: never }
  | {
      status: "unconfirmed";
      reason: "board-approval-missing" | "board-approval-after-grant";
      evidence: Evidence;
    }
  | {
      status: "unconfirmed";
      reason:
        | "unknown-grant-class"
        | "ambiguous-plan-class"
        | "class-not-visible";
      evidence?: never;
    };

type GrantValuation = Readonly<
  {
    grantId: OcfIssuance["id"];
    securityId: OcfIssuance["security_id"];
    grantDate: string;
    lookbackStart: string;
    stockPlanId: string | undefined;
    stockClassId?: string;
    classSourceId?: string;
  } & ValuationResult
>;

function classEvidence(
  snapshot: Snapshot,
  grant: OcfIssuance,
  stockPlanId: string | undefined,
): ClassEvidence {
  const explicit = textField(grant, "stock_class_id");
  if (explicit !== undefined)
    return { stockClassId: explicit, classSourceId: grant.id };
  if (stockPlanId === undefined) return { reason: "unknown-grant-class" };

  // T15 verifies the dated plan reference, including both OCF plan shapes.
  const plan = snapshot.objectById(stockPlanId)!;
  const classes = textList(plan, "stock_class_ids");
  const soleClass =
    classes.length === 1 ? classes[0] : textField(plan, "stock_class_id");
  if (soleClass !== undefined)
    return { stockClassId: soleClass, classSourceId: stockPlanId };
  return {
    reason: classes.length > 1 ? "ambiguous-plan-class" : "unknown-grant-class",
    classSourceId: stockPlanId,
  };
}

function lookbackStart(date: string) {
  const year = Number(date.slice(0, 4));
  if (year === 0) return "0000-01-01";
  const monthDay = date.endsWith("-02-29") ? "-02-28" : date.slice(4);
  return String(year - 1).padStart(4, "0") + monthDay;
}

function approvedFrom({ effectiveDate, boardApprovalDate }: Valuation) {
  if (boardApprovalDate === undefined) return;
  return boardApprovalDate > effectiveDate ? boardApprovalDate : effectiveDate;
}

function valuationCursor(
  valuations: readonly Valuation[],
  dateOf: (valuation: Valuation) => string | undefined,
) {
  const queue = valuations
    .flatMap((valuation) => {
      const date = dateOf(valuation);
      return date === undefined ? [] : [{ date, valuation }];
    })
    .sort((left, right) => compareText(left.date, right.date));

  let index = 0;
  let best: Evidence | undefined;
  // Each cursor sees grant dates in ascending order and advances at most once
  // per valuation. Select the latest effective date among available records.
  return (grantDate: string) => {
    while (index < queue.length && queue[index].date <= grantDate) {
      const { valuation } = queue[index++];
      if (!best || best.effectiveDate < valuation.effectiveDate) {
        best = Object.freeze({ ...valuation, sameEffectiveDateCount: 1 });
      } else if (best.effectiveDate === valuation.effectiveDate) {
        const first =
          compareText(valuation.valuationId, best.valuationId) < 0
            ? valuation
            : best;
        best = Object.freeze({
          ...first,
          sameEffectiveDateCount: best.sameEffectiveDateCount + 1,
        });
      }
    }
    return best;
  };
}

function classValuations(valuations: readonly Valuation[]) {
  const effectiveAt = valuationCursor(valuations, (item) => item.effectiveDate);
  const approvedAt = valuationCursor(valuations, approvedFrom);

  return (date: string, start: string): ValuationResult => {
    const approved = approvedAt(date);
    if (approved && approved.effectiveDate >= start)
      return {
        status: "current",
        reason: "dated-board-approval",
        evidence: approved,
      };

    const effective = effectiveAt(date);
    if (approved && (!effective || effective.effectiveDate < start))
      return {
        status: "stale",
        reason: "outside-lookback",
        evidence: approved,
      };
    if (effective)
      return {
        status: "unconfirmed",
        reason:
          effective.boardApprovalDate === undefined
            ? "board-approval-missing"
            : "board-approval-after-grant",
        evidence: effective,
      };

    return { status: "missing", reason: "no-effective-class-409a" };
  };
}

function valuationLookups(snapshot: Snapshot) {
  const byClass = new Map<string, Valuation[]>();
  for (const record of snapshot.records) {
    if (
      record.object_type !== "VALUATION" ||
      textField(record, "valuation_type") !== "409A"
    )
      continue;
    const classId = textField(record, "stock_class_id")!;
    const valuation = {
      valuationId: record.id,
      effectiveDate: textField(record, "effective_date")!,
      boardApprovalDate: textField(record, "board_approval_date"),
    };
    const previous = byClass.get(classId);
    if (previous) previous.push(valuation);
    else byClass.set(classId, [valuation]);
  }
  return new Map(
    [...byClass].map(([id, valuations]) => [id, classValuations(valuations)]),
  );
}

function optionGrants(snapshot: Snapshot) {
  return snapshot.transactions
    .filter((transaction): transaction is OcfIssuance => {
      if (
        transaction.object_type !== "TX_PLAN_SECURITY_ISSUANCE" &&
        transaction.object_type !== "TX_EQUITY_COMPENSATION_ISSUANCE"
      )
        return false;
      switch (textField(transaction, "compensation_type")) {
        case "OPTION":
        case "OPTION_ISO":
        case "OPTION_NSO":
          return !snapshot.resultParentBySecurityId(
            (transaction as OcfIssuance).security_id,
          );
        default:
          return false;
      }
    })
    .sort(
      (left, right) =>
        compareText(left.date, right.date) || compareText(left.id, right.id),
    );
}

/** Check historical grants in the validated T15 snapshot used by T17 replay. */
export function checkGrantValuations(
  snapshot: Snapshot,
): readonly GrantValuation[] {
  const lookups = valuationLookups(snapshot);
  return Object.freeze(
    optionGrants(snapshot).map((grant): GrantValuation => {
      const stockPlanId = textField(grant, "stock_plan_id");
      const resolved = classEvidence(snapshot, grant, stockPlanId);
      const sources = {
        grantId: grant.id,
        securityId: grant.security_id,
        grantDate: grant.date,
        lookbackStart: lookbackStart(grant.date),
        stockPlanId,
        stockClassId: resolved.stockClassId,
        classSourceId: resolved.classSourceId,
      };
      if ("reason" in resolved)
        return Object.freeze({
          ...sources,
          status: "unconfirmed",
          reason: resolved.reason,
        });

      // T15 places the grant on or after formation. Apply the T62 stock class
      // visibility rule on the grant date, including classes named by a plan.
      const stockClass = snapshot.objectById(resolved.stockClassId);
      if (!stockClass || (effectiveDate(stockClass) ?? grant.date) > grant.date)
        return Object.freeze({
          ...sources,
          status: "unconfirmed",
          reason: "class-not-visible",
        });

      const lookup = lookups.get(resolved.stockClassId);
      const result: ValuationResult = lookup?.(
        grant.date,
        sources.lookbackStart,
      ) ?? {
        status: "missing",
        reason: "no-effective-class-409a",
      };
      return Object.freeze({ ...sources, ...result });
    }),
  );
}
