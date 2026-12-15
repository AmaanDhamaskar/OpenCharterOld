import { ExactValue, MAX_DECIMAL_DIGITS } from "./exact-value.ts";
import { convertNote, type NoteConversionInput } from "./note-conversion.ts";
import { isDate } from "./ocf/schema-formats.ts";
import type { priceRound } from "./priced-round.ts";
import {
  applyScenarioOwnershipStage,
  type ScenarioOwnershipBalances,
} from "./scenario-ownership.ts";

type PricedRound = ReturnType<typeof priceRound>;
type FixedCap = NonNullable<NoteConversionInput["cap"]> & {
  readonly basis: "fixed";
};
type ConfirmedTerms = Omit<NoteConversionInput, "roundPrice" | "cap"> & {
  readonly cap: FixedCap | null;
};

export interface ConfirmedOwnershipNote {
  readonly noteId: string;
  readonly holderId: string;
  readonly classId: string;
  readonly terms: ConfirmedTerms;
}

export interface IndependentNoteFinancing {
  readonly basis: "independent-of-notes";
  readonly currency: string;
  readonly conversionDate: string;
  readonly round: Pick<PricedRound, "price" | "classDelta">;
}

type PriceSource =
  | {
      readonly kind: "note";
      readonly noteId: string;
      readonly amount: ExactValue;
    }
  | { readonly kind: "cash"; readonly amount: ExactValue };

const maxNotes = 64;
const shareLimit = 10n ** BigInt(MAX_DECIMAL_DIGITS);
const priceLimit = shareLimit * shareLimit;
const one = ExactValue.fromInteger(1n);
const invalidTerms = "Invalid or unsupported note ownership terms";

function ownData<T>(source: object, key: PropertyKey): T {
  if (typeof source !== "object" || source === null) {
    throw new TypeError(invalidTerms);
  }
  const field = Object.getOwnPropertyDescriptor(source, key);
  if (!field || !Object.hasOwn(field, "value")) {
    throw new TypeError(invalidTerms);
  }
  return field.value as T;
}

function record<T extends object>(source: T, fields: readonly (keyof T)[]): T {
  if (typeof source !== "object" || source === null) {
    throw new TypeError(invalidTerms);
  }
  const prototype: unknown = Object.getPrototypeOf(source);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    Reflect.ownKeys(source).length !== fields.length
  ) {
    throw new TypeError(invalidTerms);
  }
  const result = Object.create(null) as T;
  for (const field of fields) result[field] = ownData(source, field);
  return result;
}

function identifier(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 128 ||
    !/\S/u.test(value) ||
    /\p{Cc}/u.test(value)
  ) {
    throw new TypeError("Invalid note ownership identifier");
  }
  return value;
}

function compareIds(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function captureFinancing(input: IndependentNoteFinancing) {
  const { basis, currency, conversionDate, round } = record(input, [
    "basis",
    "currency",
    "conversionDate",
    "round",
  ]);
  if (basis !== "independent-of-notes") {
    throw new RangeError(
      "Financing price must be independent of note issuance",
    );
  }
  if (
    typeof currency !== "string" ||
    currency.length !== 3 ||
    !/^[A-Z]{3}$/.test(currency)
  ) {
    throw new TypeError("Expected one three-letter uppercase currency code");
  }
  if (
    typeof conversionDate !== "string" ||
    conversionDate.length !== 10 ||
    conversionDate.startsWith("0000") ||
    !isDate(conversionDate)
  ) {
    throw new RangeError("Expected an explicit civil conversion date");
  }

  let amount: ExactValue;
  try {
    amount = one.multiply(ownData(round, "price"));
  } catch {
    throw new TypeError("Expected a trusted ExactValue financing price");
  }
  if (
    amount.numerator <= 0n ||
    amount.numerator >= priceLimit ||
    amount.denominator >= priceLimit
  ) {
    throw new RangeError("Financing price is out of range");
  }

  const delta = ownData<PricedRound["classDelta"]>(round, "classDelta");
  const cash = record(delta, ["classId", "shares"]);
  const cashClassId = identifier(cash.classId);
  if (
    typeof cash.shares !== "bigint" ||
    cash.shares < 0n ||
    cash.shares >= shareLimit
  ) {
    throw new RangeError("Financing shares are out of range");
  }
  return {
    basis,
    conversionDate,
    roundPrice: { currency, amount },
    cashClassId,
    cashShares: cash.shares,
  };
}

function captureNotes(source: readonly ConfirmedOwnershipNote[]) {
  if (
    !Array.isArray(source) ||
    Object.getPrototypeOf(source) !== Array.prototype
  ) {
    throw new TypeError("Expected a plain note list");
  }
  const count = ownData<number>(source, "length");
  if (!Number.isInteger(count) || count < 0 || count > maxNotes) {
    throw new RangeError("Note list exceeds its size limit");
  }
  if (Reflect.ownKeys(source).length !== count + 1) {
    throw new TypeError("Expected a dense list of notes");
  }
  const seen = new Set<string>();
  return Array.from({ length: count }, (_, index) => {
    const { noteId, holderId, classId, terms } = record(
      ownData<ConfirmedOwnershipNote>(source, index),
      ["noteId", "holderId", "classId", "terms"],
    );
    const id = identifier(noteId);
    if (seen.has(id)) throw new RangeError("Duplicate note identity");
    seen.add(id);
    return {
      noteId: id,
      holderId: identifier(holderId),
      classId: identifier(classId),
      terms: record(terms, [
        "principal",
        "annualRate",
        "accrualStart",
        "conversionDate",
        "dayCount",
        "accrual",
        "interestTreatment",
        "cap",
        "discountRate",
        "priceChoice",
        "shareRounding",
      ]),
    };
  }).sort((left, right) => compareIds(left.noteId, right.noteId));
}

function fixedCap(cap: ConfirmedTerms["cap"]): NoteConversionInput["cap"] {
  if (cap === null) return null;
  const { basis, valuation, capitalizationShares } = record(cap, [
    "basis",
    "valuation",
    "capitalizationShares",
  ]);
  if (
    basis !== "fixed" ||
    typeof capitalizationShares !== "bigint" ||
    capitalizationShares <= 0n ||
    capitalizationShares >= shareLimit
  ) {
    throw new RangeError("Expected a confirmed fixed cap capitalization");
  }
  return { valuation, capitalizationShares };
}

function addShares(totals: Map<string, bigint>, id: string, shares: bigint) {
  totals.set(id, (totals.get(id) ?? 0n) + shares);
}

function sortedEntries<T>(values: Map<string, T>) {
  return [...values].sort(([left], [right]) => compareIds(left, right));
}

/** Apply confirmed whole note shares as their own scenario ownership stage. */
export function applyNoteOwnership(
  opening: ScenarioOwnershipBalances,
  pricing: IndependentNoteFinancing,
  notes: readonly ConfirmedOwnershipNote[],
) {
  const financing = captureFinancing(pricing);
  const { conversionDate, roundPrice, cashClassId, cashShares } = financing;
  const holderTotals = new Map<string, bigint>();
  const classTotals = new Map<string, bigint>();
  const pricesByClass = new Map<string, PriceSource[]>();
  let convertedShares = 0n;
  const conversions = captureNotes(notes).map(({ terms, ...destination }) => {
    if (terms.conversionDate !== conversionDate) {
      throw new RangeError("Notes must share the confirmed conversion date");
    }
    const conversion = convertNote({
      ...terms,
      cap: fixedCap(terms.cap),
      roundPrice,
    });
    const { noteId, holderId, classId } = destination;
    const { shares, conversionPrice } = conversion;
    if (shares > 0n) {
      addShares(holderTotals, holderId, shares);
      addShares(classTotals, classId, shares);
      convertedShares += shares;
      const prices = pricesByClass.get(classId) ?? [];
      prices.push({ kind: "note", noteId, amount: conversionPrice.amount });
      pricesByClass.set(classId, prices);
    }
    return { ...destination, ...conversion };
  });

  const holderDeltas = sortedEntries(holderTotals).map(
    ([holderId, shares]) => ({ holderId, shares }),
  );
  const classDeltas = sortedEntries(classTotals).map(([classId, shares]) => ({
    classId,
    shares,
  }));
  const openingShares = ownData<bigint>(opening, "fullyDilutedShares");
  if (
    typeof openingShares !== "bigint" ||
    openingShares < 0n ||
    openingShares >= shareLimit
  ) {
    throw new RangeError("Opening share count is out of range");
  }
  const closingFullyDilutedShares = openingShares + convertedShares;
  const ownership = applyScenarioOwnershipStage(opening, {
    holderDeltas,
    classDeltas,
    closingFullyDilutedShares,
  });
  const pool = ownership.before.availablePool;
  if (
    conversions.some(
      ({ holderId, classId }) =>
        holderId === pool.holderId || classId === pool.classId,
    )
  ) {
    throw new RangeError(
      "Note destinations must be separate from the available pool",
    );
  }

  const openingByClass = new Map(
    ownership.before.classes.map(({ id, shares }) => [id, shares]),
  );
  const classPrices = sortedEntries(pricesByClass).map(([classId, sources]) => {
    if (classId === cashClassId && cashShares > 0n) {
      sources.push({ kind: "cash", amount: roundPrice.amount });
    }
    const { amount } = sources[0];
    const uniform = sources.every(
      (price) => amount.compare(price.amount) === 0,
    );
    const status = uniform ? "uniform" : "mixed";
    return {
      classId,
      openingShares: openingByClass.get(classId) ?? 0n,
      sources,
      status,
      issuePrice: uniform
        ? { classId, currency: roundPrice.currency, amount }
        : null,
    };
  });
  return {
    financing,
    conversions,
    convertedShares,
    holderDeltas,
    classDeltas,
    closingFullyDilutedShares,
    ownership,
    classPrices,
  };
}
