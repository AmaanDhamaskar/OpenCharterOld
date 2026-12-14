import { ExactValue, MAX_SCALE } from "./exact-value.ts";

type Money = { amount: string; currency: string };
type PreferredTerms = {
  issuePrice: Money;
  seniority: string;
  preferenceMultiple: string;
  election: "retain" | "convert";
  conversionAllowed: boolean;
  commonEquivalentShares?: bigint;
} & (
  | { participation: "none"; participationCapMultiple?: never }
  | { participation: "participating"; participationCapMultiple?: string }
);

type StockClass = { classId: string; outstandingShares: bigint } & (
  | { kind: "common"; preferred?: never }
  | { kind: "preferred"; preferred: PreferredTerms }
);

export interface WaterfallInput {
  proceeds: Money;
  classes: readonly StockClass[];
  payoutScale: number;
}

interface ClassTerms {
  classId: string;
  treatment: "common" | "retain" | "convert";
  seniority: ExactValue;
  preferenceClaim: ExactValue;
  participationCap: ExactValue | undefined;
  residualShares: ExactValue;
  preferencePaid: ExactValue;
}

const maxClasses = 256;
const maxDigits = 64;
const shareLimit = 10n ** BigInt(maxDigits);
const integer = ExactValue.fromInteger;
const zero = integer(0n);

function amount(text: string): ExactValue {
  if (
    typeof text !== "string" ||
    text.length > maxDigits + 2 ||
    text.replace(/[+.-]/g, "").length > maxDigits
  ) {
    throw new RangeError("Waterfall requires a bounded decimal string");
  }
  const value = ExactValue.fromDecimal(text);
  if (value.compare(zero) < 0) {
    throw new RangeError("Waterfall terms must be nonnegative");
  }
  return value;
}

function shareCount(shares: bigint): ExactValue {
  if (typeof shares !== "bigint" || shares < 0n || shares >= shareLimit) {
    throw new RangeError("Waterfall requires bounded nonnegative whole shares");
  }
  return integer(shares);
}

function readClass(row: StockClass, currency: string): ClassTerms {
  const classId = row?.classId;
  if (
    !row ||
    typeof classId !== "string" ||
    classId.length > 128 ||
    !/\S/.test(classId) ||
    /\p{Cc}/u.test(classId)
  ) {
    throw new TypeError("Invalid waterfall class identifier");
  }
  const { outstandingShares, kind, preferred: terms } = row;
  const outstanding = shareCount(outstandingShares);
  const base = { classId, preferencePaid: zero };
  if (kind === "common" && terms === undefined) {
    return {
      ...base,
      treatment: "common",
      seniority: zero,
      preferenceClaim: zero,
      participationCap: undefined,
      residualShares: outstanding,
    };
  }
  if (kind !== "preferred" || !terms) {
    throw new TypeError("Invalid waterfall class terms");
  }

  const {
    election,
    participation,
    conversionAllowed,
    commonEquivalentShares,
    issuePrice,
    preferenceMultiple,
    participationCapMultiple,
    seniority,
  } = terms;
  if (
    (election !== "retain" && election !== "convert") ||
    (participation !== "none" && participation !== "participating") ||
    typeof conversionAllowed !== "boolean" ||
    (election === "convert" && !conversionAllowed) ||
    (participation === "none" && participationCapMultiple !== undefined)
  ) {
    throw new TypeError(
      "Invalid preferred waterfall election or participation terms",
    );
  }
  const needsEquivalents =
    conversionAllowed || participation === "participating";
  if (needsEquivalents !== (commonEquivalentShares !== undefined)) {
    throw new TypeError("Inconsistent common-equivalent share terms");
  }
  const equivalents =
    commonEquivalentShares === undefined
      ? zero
      : shareCount(commonEquivalentShares);
  if (
    needsEquivalents &&
    (outstanding.numerator === 0n) !== (equivalents.numerator === 0n)
  ) {
    throw new RangeError(
      "Common-equivalent shares must match the presence of outstanding shares",
    );
  }
  if (issuePrice?.currency !== currency) {
    throw new TypeError("Waterfall money must use the proceeds currency");
  }
  const basis = outstanding.multiply(amount(issuePrice.amount));
  const multiple = amount(preferenceMultiple);
  const capMultiple =
    participationCapMultiple === undefined
      ? undefined
      : amount(participationCapMultiple);
  if (capMultiple && capMultiple.compare(multiple) < 0) {
    throw new RangeError(
      "Participation cap cannot be below the liquidation preference",
    );
  }
  return {
    ...base,
    treatment: election,
    seniority: amount(seniority),
    preferenceClaim: basis.multiply(multiple),
    participationCap: capMultiple?.multiply(basis),
    residualShares:
      election === "convert" || participation === "participating"
        ? equivalents
        : zero,
  };
}

function payPreferences(classes: ClassTerms[], proceeds: ExactValue) {
  const preferred = classes
    .filter((row) => row.treatment === "retain")
    .sort((left, right) => right.seniority.compare(left.seniority));
  let remaining = proceeds;
  const tiers = [];
  for (let start = 0; start < preferred.length;) {
    const { seniority } = preferred[start];
    let end = start + 1;
    while (
      end < preferred.length &&
      preferred[end].seniority.compare(seniority) === 0
    ) {
      end++;
    }
    const group = preferred.slice(start, end);
    const claim = group.reduce(
      (total, row) => total.add(row.preferenceClaim),
      zero,
    );
    const paid = claim.compare(remaining) <= 0 ? claim : remaining;
    const fraction = claim.numerator === 0n ? zero : paid.divide(claim);
    for (const row of group) {
      row.preferencePaid = row.preferenceClaim.multiply(fraction);
    }
    remaining = remaining.subtract(paid);
    tiers.push({
      seniority,
      classIds: group.map((row) => row.classId),
      claim,
      paid,
      remaining,
    });
    start = end;
  }
  return { tiers, remaining };
}

type Cap = {
  classId: string;
  room: ExactValue;
  level: ExactValue;
  shares: ExactValue;
};

type ParticipationBand = {
  fromPerShare: ExactValue;
  toPerShare: ExactValue;
  activeShares: ExactValue;
  paid: ExactValue;
  cappedClassIds: string[];
};

function payResidual(classes: ClassTerms[], proceeds: ExactValue) {
  const bands: ParticipationBand[] = [];
  const capLevels = new Map<string, ExactValue>();
  if (proceeds.numerator === 0n) {
    return { bands, perShare: zero, capLevels, unallocated: zero };
  }

  const caps: Cap[] = [];
  let activeShares = zero;
  for (const row of classes) {
    if (row.residualShares.numerator === 0n) continue;
    activeShares = activeShares.add(row.residualShares);
    if (row.treatment === "retain" && row.participationCap) {
      const room = row.participationCap.subtract(row.preferencePaid);
      const level = room.divide(row.residualShares);
      caps.push({
        classId: row.classId,
        room,
        level,
        shares: row.residualShares,
      });
      capLevels.set(row.classId, level);
    }
  }
  caps.sort((left, right) => left.level.compare(right.level));
  let settled = zero;
  let spent = zero;
  let perShare = zero;
  for (let start = 0; start < caps.length;) {
    const { level } = caps[start];
    // Directly price the threshold for all still-eligible shares, plus settled caps.
    const spentAtCap = settled.add(level.multiply(activeShares));
    if (spentAtCap.compare(proceeds) > 0) break;

    const cappedClassIds = [];
    let end = start;
    let nextActive = activeShares;
    do {
      const cap = caps[end++];
      cappedClassIds.push(cap.classId);
      settled = settled.add(cap.room);
      nextActive = nextActive.subtract(cap.shares);
    } while (end < caps.length && caps[end].level.compare(level) === 0);
    bands.push({
      fromPerShare: perShare,
      toPerShare: level,
      activeShares,
      paid: spentAtCap.subtract(spent),
      cappedClassIds,
    });
    activeShares = nextActive;
    spent = spentAtCap;
    perShare = level;
    start = end;
  }
  if (activeShares.numerator > 0n && spent.compare(proceeds) < 0) {
    const level = proceeds.subtract(settled).divide(activeShares);
    bands.push({
      fromPerShare: perShare,
      toPerShare: level,
      activeShares,
      paid: proceeds.subtract(spent),
      cappedClassIds: [],
    });
    perShare = level;
    spent = proceeds;
  }
  return { bands, perShare, capLevels, unallocated: proceeds.subtract(spent) };
}

/** Allocate one exit under caller-provided class-level elections. */
export function waterfall(input: WaterfallInput) {
  const { currency, amount: proceedsText } = input.proceeds;
  if (
    typeof currency !== "string" ||
    currency.length !== 3 ||
    !/^[A-Z]+$/.test(currency)
  ) {
    throw new TypeError("Invalid waterfall currency code");
  }
  const proceeds = amount(proceedsText);
  const { classes, payoutScale } = input;
  if (
    !Number.isInteger(payoutScale) ||
    payoutScale < 0 ||
    payoutScale > MAX_SCALE
  ) {
    throw new RangeError("Invalid waterfall payout scale");
  }
  if (!Array.isArray(classes)) {
    throw new RangeError("Invalid waterfall class list or count");
  }
  const count = classes.length;
  if (!Number.isInteger(count) || count < 0 || count > maxClasses) {
    throw new RangeError("Invalid waterfall class list or count");
  }
  const seen = new Set<string>();
  const ordered: ClassTerms[] = [];
  for (let index = 0; index < count; index++) {
    const terms = readClass(classes[index], currency);
    if (seen.has(terms.classId))
      throw new TypeError("Duplicate waterfall class identifier");
    seen.add(terms.classId);
    ordered.push(terms);
  }
  ordered.sort((left, right) =>
    left.classId < right.classId ? -1 : left.classId > right.classId ? 1 : 0,
  );

  const preferences = payPreferences(ordered, proceeds);
  const residual = payResidual(ordered, preferences.remaining);
  let payoutUnits = 0n;
  const allocations = ordered.map((row) => {
    const capLevel = residual.capLevels.get(row.classId);
    const level =
      capLevel && capLevel.compare(residual.perShare) < 0
        ? capLevel
        : residual.perShare;
    const residualPaid = level.multiply(row.residualShares);
    const exactPayout = row.preferencePaid.add(residualPaid);
    const units = exactPayout.round(payoutScale, "floor");
    payoutUnits += units;
    return { ...row, residualPaid, exactPayout, payoutUnits: units };
  });
  const paid = ExactValue.fromRatio(payoutUnits, 10n ** BigInt(payoutScale));
  const unspentProceeds = proceeds.subtract(paid);
  return {
    currency,
    payoutScale,
    proceeds,
    allocations,
    preferenceTiers: preferences.tiers,
    participationBands: residual.bands,
    payoutUnits,
    unallocated: residual.unallocated,
    roundingResidual: unspentProceeds.subtract(residual.unallocated),
    unspentProceeds,
  };
}
