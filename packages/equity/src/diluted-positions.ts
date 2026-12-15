import type { AwardVestingBalances } from "./award-vesting-balances.ts";
import {
  buildConversionBasis,
  summarizeConversionBasis,
} from "./conversion-basis.ts";
import { ExactValue } from "./exact-value.ts";
import type { replayInstruments } from "./instrument-replay.ts";
import { compareText } from "./ocf/replay-order.ts";
import { textField, textList } from "./ocf/relationship-types.ts";
import type { replayPlans } from "./plan-replay.ts";
import type { replayWarrants } from "./warrant-replay.ts";

type Instruments = Extract<
  ReturnType<typeof replayInstruments>,
  { ok: true }
>["value"];
type Award = Instruments["awards"]["outstanding"][number];
type Warrants = ReturnType<typeof replayWarrants>;
type WarrantQuantity = Extract<
  Warrants,
  { ok: true }
>["value"]["outstanding"][number]["quantity"];
type ConversionBasis = ReturnType<typeof buildConversionBasis>;
type ReportingQuantity = ReturnType<ConversionBasis["quantityForClass"]>;
type KnownQuantity = Extract<ReportingQuantity, { kind: "known" }>;
type KnownTotal = ReturnType<typeof summarizeConversionBasis>;

type Replays = Readonly<{
  awardVesting:
    | { ok: true; value: AwardVestingBalances }
    | { ok: false; code: string; sourceId?: string };
  plans: ReturnType<typeof replayPlans>;
  warrants: Warrants;
}>;
type ReplayProblem = Readonly<{
  stage: keyof Replays;
  code: string;
  sourceId?: string;
}>;

type EntrySource = Readonly<{
  id: string;
  holderId: string | null;
  stockClassId: string | null;
  shares: bigint | null;
  sourceIds: readonly string[];
}> &
  (
    | Readonly<{ kind: "stock" | "award"; securityId: string }>
    | Readonly<{
        kind: "pending-delivery";
        securityId: string;
        settlesOn: string;
        resultSecurityIds: readonly string[];
      }>
    | Readonly<{
        kind: "warrant";
        securityId: string;
        warrantQuantity: WarrantQuantity;
      }>
    | Readonly<{
        kind: "available-reserve";
        candidateClassIds: readonly string[];
      }>
  );

type EntryProblem =
  | "missing-quantity"
  | "reported-quantity"
  | "unresolved-source-class"
  | "overdrawn-reserve"
  | Extract<ReportingQuantity, { kind: "unavailable" }>["reason"];

type Entry = EntrySource &
  Readonly<{
    reportingQuantity: ReportingQuantity | null;
    problems: readonly EntryProblem[];
  }>;

type TotalProblem = EntryProblem | "incompatible-bases" | "unavailable-replay";

const zero = ExactValue.fromInteger(0n);

function sourceIds(...ids: (string | undefined)[]): readonly string[] {
  return Object.freeze([...new Set(ids.filter((id) => id !== undefined))]);
}

function awardSource(award: Award) {
  const { issuance, originalIssuance, stockClassId } = award;
  return {
    securityId: issuance.security_id,
    holderId: issuance.stakeholder_id,
    stockClassId: stockClassId ?? null,
    sourceIds: sourceIds(issuance.id, originalIssuance.id),
  };
}

function makeEntry(
  basis: ConversionBasis,
  source: EntrySource,
  normalized?: ReportingQuantity,
): Entry {
  const { shares, stockClassId } = source;
  const problems: EntryProblem[] = [];
  let reportingQuantity: ReportingQuantity | null = null;

  if (shares === null) {
    problems.push(
      source.kind === "warrant" && source.warrantQuantity.kind === "reported"
        ? "reported-quantity"
        : "missing-quantity",
    );
  } else if (shares < 0n) {
    problems.push("overdrawn-reserve");
  }
  if (shares !== 0n && stockClassId === null)
    problems.push("unresolved-source-class");

  if (shares !== null && shares > 0n && stockClassId !== null) {
    reportingQuantity =
      normalized ?? basis.quantityForClass(stockClassId, shares);
    if (reportingQuantity.kind === "unavailable")
      problems.push(reportingQuantity.reason);
  }
  return Object.freeze({
    ...source,
    reportingQuantity,
    problems: Object.freeze(problems),
  });
}

function knownQuantity(entry: Entry): KnownQuantity[] {
  const quantity = entry.reportingQuantity;
  return quantity?.kind === "known" ? [quantity] : [];
}

function compareGroupIds(left: string | null, right: string | null) {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return compareText(left, right);
}

function groupEntries(
  entries: readonly Entry[],
  key: "holderId" | "stockClassId",
) {
  const groups = new Map<string | null, Entry[]>();
  for (const entry of entries) {
    const id = entry[key];
    const group = groups.get(id);
    if (group) group.push(entry);
    else groups.set(id, [entry]);
  }
  return [...groups]
    .sort(([left], [right]) => compareGroupIds(left, right))
    .map(([id, group]) => ({
      id,
      entries: Object.freeze(group),
      knownTotal: summarizeConversionBasis(group.flatMap(knownQuantity)),
    }));
}

function percentage(part: KnownTotal, whole: KnownTotal): ExactValue | null {
  if (whole.kind !== "complete" || whole.equivalent.numerator === 0n)
    return null;
  if (part.kind === "empty") return zero;
  if (part.kind !== "complete") return null;
  return percentageOfRatio(
    part.equivalent.numerator * whole.equivalent.denominator,
    part.equivalent.denominator * whole.equivalent.numerator,
  );
}

export function percentageOfRatio(part: bigint, whole: bigint): ExactValue {
  const numerator = 100n * part;
  const denominator = whole;

  // Reduce the scaled ratio before enforcing the ExactValue component limit.
  let divisor = numerator;
  let remainder = denominator;
  while (remainder !== 0n) {
    const nextRemainder = divisor % remainder;
    divisor = remainder;
    remainder = nextRemainder;
  }
  return ExactValue.fromRatio(numerator / divisor, denominator / divisor);
}

/** Collect the dilution entries at the checked replay cutoff. */
export function collectDilutedPositions(
  instruments: Instruments,
  { awardVesting, plans, warrants }: Replays,
) {
  const basis = buildConversionBasis(instruments.stock);
  const { asOf } = basis;
  const entries: Entry[] = [];
  const replayProblems: ReplayProblem[] = [];

  for (const { position, quantity } of basis.positions) {
    const { issuance, parent, split } = position;
    entries.push(
      makeEntry(
        basis,
        {
          kind: "stock",
          id: issuance.id,
          securityId: position.securityId,
          holderId: position.stakeholderId,
          stockClassId: position.stockClassId,
          shares: position.quantity,
          sourceIds: sourceIds(issuance.id, parent?.id, split?.id),
        },
        quantity,
      ),
    );
  }

  let awards = instruments.awards.outstanding;
  let settlements = instruments.awards.movements;
  if (!awardVesting.ok) {
    replayProblems.push({
      stage: "awardVesting",
      code: awardVesting.code,
      sourceId: awardVesting.sourceId,
    });
  } else if (awardVesting.value.asOf !== asOf) {
    replayProblems.push({ stage: "awardVesting", code: "invalid_cutoff" });
  } else {
    awards = awardVesting.value.outstanding.map(({ award }) => award);
    const { settlements: checked } = awardVesting.value;
    settlements = checked.map(({ movement }) => movement);
  }
  for (const award of awards) {
    entries.push(
      makeEntry(basis, {
        ...awardSource(award),
        kind: "award",
        id: award.issuance.id,
        shares: award.quantity,
      }),
    );
  }
  for (const movement of settlements) {
    if (!("settlement" in movement) || movement.settlement.kind !== "pending")
      continue;
    const { transaction, source, settlement } = movement;
    const award = awardSource(source);
    entries.push(
      makeEntry(basis, {
        ...award,
        kind: "pending-delivery",
        id: transaction.id,
        shares: movement.quantity,
        sourceIds: sourceIds(transaction.id, ...award.sourceIds),
        settlesOn: settlement.date,
        resultSecurityIds: Object.freeze(
          [...settlement.securityIds].sort(compareText),
        ),
      }),
    );
  }

  if (warrants.ok) {
    for (const warrant of warrants.value.outstanding) {
      const { issuance, originalIssuance, quantity } = warrant;
      entries.push(
        makeEntry(basis, {
          kind: "warrant",
          id: issuance.id,
          securityId: issuance.security_id,
          holderId: warrant.holderId,
          stockClassId: warrant.targetStockClassId ?? null,
          shares: quantity.kind === "exact" ? quantity.shares : null,
          sourceIds: sourceIds(issuance.id, originalIssuance.id),
          warrantQuantity: quantity,
        }),
      );
    }
  } else {
    replayProblems.push({
      stage: "warrants",
      code: warrants.code,
      sourceId: "sourceId" in warrants ? warrants.sourceId : undefined,
    });
  }

  if (plans.ok) {
    for (const { plan, available, authorizationSourceId } of plans.value) {
      const legacyClass = textField(plan, "stock_class_id");
      const candidateClassIds = sourceIds(
        ...(legacyClass === undefined
          ? [...textList(plan, "stock_class_ids")].sort(compareText)
          : [legacyClass]),
      );
      entries.push(
        makeEntry(basis, {
          kind: "available-reserve",
          id: plan.id,
          holderId: null,
          stockClassId:
            candidateClassIds.length === 1 ? candidateClassIds[0] : null,
          shares: available,
          sourceIds: sourceIds(plan.id, authorizationSourceId),
          candidateClassIds,
        }),
      );
    }
  } else {
    replayProblems.push({
      stage: "plans",
      code: plans.code,
      sourceId: plans.sourceId,
    });
  }

  entries.sort((left, right) => compareText(left.id, right.id));
  return { asOf, entries, replayProblems, conversionBasis: basis };
}

/** Reconcile the checked replay results of one ledger revision and cutoff. */
export function buildDilutedPositions(
  instruments: Instruments,
  replays: Replays,
) {
  const { asOf, entries, replayProblems, conversionBasis } =
    collectDilutedPositions(instruments, replays);
  const unpricedInstruments = instruments.convertibles.outstanding.map(
    ({ issuance, originalIssuance, principal }) =>
      Object.freeze({
        securityId: issuance.security_id,
        holderId: issuance.stakeholder_id,
        instrumentType: textField(issuance, "convertible_type"),
        sourceIds: sourceIds(issuance.id, originalIssuance.id),
        principal,
      }),
  );

  return Object.freeze({
    asOf,
    ...summarizePositionEntries(entries, replayProblems.length > 0),
    replayProblems: Object.freeze(
      replayProblems.map((item) => Object.freeze(item)),
    ),
    unpricedInstruments: Object.freeze(unpricedInstruments),
    conversionBasis,
  });
}

/** Reconcile holder and class subtotals in one common reporting unit. */
export function summarizePositionEntries(
  entries: readonly Entry[],
  unavailableReplay = false,
) {
  const holders = groupEntries(entries, "holderId");
  const classes = groupEntries(entries, "stockClassId");
  const knownTotal = summarizeConversionBasis(entries.flatMap(knownQuantity));
  const problems = new Set<TotalProblem>();
  if (unavailableReplay) problems.add("unavailable-replay");
  for (const entry of entries)
    for (const problem of entry.problems) problems.add(problem);
  function recordProblems(subtotal: KnownTotal) {
    if (subtotal.kind !== "unavailable") return;
    for (const problem of subtotal.problems) {
      if (problem !== "unresolved-quantities") problems.add(problem);
    }
  }
  recordProblems(knownTotal);
  for (const row of [...holders, ...classes]) recordProblems(row.knownTotal);

  const percentages = new Map<(typeof holders)[number], ExactValue | null>();
  if (problems.size === 0) {
    try {
      for (const row of [...holders, ...classes])
        percentages.set(row, percentage(row.knownTotal, knownTotal));
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      problems.add("numeric-limit");
    }
  }

  const complete = problems.size === 0;
  function withPercentage(row: (typeof holders)[number]) {
    return Object.freeze({
      ...row,
      percentage: complete ? (percentages.get(row) ?? null) : null,
    });
  }
  return Object.freeze({
    entries: Object.freeze(entries),
    byHolder: Object.freeze(holders.map(withPercentage)),
    byClass: Object.freeze(classes.map(withPercentage)),
    knownTotal,
    total: Object.freeze(
      complete
        ? {
            kind: "complete" as const,
            equivalent:
              knownTotal.kind === "complete" ? knownTotal.equivalent : zero,
            basisClassId:
              knownTotal.kind === "complete" ? knownTotal.basisClassId : null,
          }
        : { kind: "unavailable" as const },
    ),
    problems: Object.freeze([...problems].sort(compareText)),
  });
}
