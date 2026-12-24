import { civilDateSchema } from "../company-record.ts";
import { decideRequestSchema, type ReviewProposal } from "../term-review.ts";

type ScalarKind = "date" | "money";

const scalarKinds: Partial<Record<ReviewProposal["field"], ScalarKind>> = {
  effectiveDate: "date",
  executionDate: "date",
  expirationDate: "date",
  renewalDate: "date",
  amount: "money",
  liabilityCap: "money",
  valuationCap: "money",
};

const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const moneyQuote =
  /^(USD|EUR|GBP|CAD|AUD|JPY)[ \t]+(-?(?:0|[1-9]\d{0,23}|[1-9]\d{0,2}(?:,\d{3}){1,7})(?:\.\d{1,12})?)$/u;
const correction = decideRequestSchema.shape.correction;

// Match M1 normalizeScalar for the isolated quote. The reader verifies its
// location and the scalar boundaries using the full authenticated page.
function normalizeScalar(kind: ScalarKind, quote: string): string | undefined {
  if (kind === "money") {
    const amount = moneyQuote.exec(quote);
    if (amount) return amount[1] + " " + amount[2].replaceAll(",", "");
    return;
  }

  const named = /^([a-z]{3,9})[ \t]+(\d{1,2}),[ \t]+(\d{4})$/iu.exec(quote);
  let isoDate = quote;
  if (named) {
    const month = months.indexOf(named[1].toLowerCase()) + 1;
    if (month === 0) return;
    isoDate = [
      named[3],
      String(month).padStart(2, "0"),
      named[2].padStart(2, "0"),
    ].join("-");
  }
  if (civilDateSchema.safeParse(isoDate).success) return isoDate;
}

type ReviewedTerm = {
  field: ReviewProposal["field"];
  quote: string;
  action: "confirm" | "correct";
  reviewedValue: string;
};

/** Validate M1 proposal and decision semantics after the review text schema. */
export function validReviewedTerm({
  field,
  quote,
  action,
  reviewedValue,
}: ReviewedTerm): boolean {
  const kind = scalarKinds[field];
  if (quote.trim() !== quote || (!kind && !/[\p{L}\p{N}]/u.test(quote))) {
    return false;
  }
  const original = kind ? normalizeScalar(kind, quote) : quote;
  if (original === undefined) return false;
  if (action === "confirm") return reviewedValue === original;
  return (
    correction.safeParse(reviewedValue).success &&
    (kind === undefined ||
      normalizeScalar(kind, reviewedValue) === reviewedValue)
  );
}
