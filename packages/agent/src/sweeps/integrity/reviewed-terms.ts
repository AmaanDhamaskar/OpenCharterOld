import {
  matchesReviewResponse,
  reviewResponseSchema,
  type ReviewProposal,
  type ReviewResponse,
} from "@opencharter/core";
import { ExactValue } from "@opencharter/equity";
import { z } from "zod";

// Match the vault extractor's scalar separators and label whitespace.
const purchaseAmountLabel =
  /(?:^|[\r\n\f\v\u0085\u2028\u2029])[ \t]*Purchase Amount[ \t]*:[^\S\r\n\f\v\u2028\u2029]*$/iu;

const fields = ["amount", "valuationCap"] as const;
type Field = (typeof fields)[number];
const money = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/u),
  amount: z.string().regex(/^[+-]?\d{1,64}(?:\.\d{1,64})?$/u),
});
type Money = z.infer<typeof money>;

export type TermCitation = {
  decisionId: string;
} & Omit<ReviewProposal["source"], "quote">;

type Term = {
  field: Field;
  ledgerValue: Money;
  reviewedValue: Money;
  citations: TermCitation[];
};

type Instrument = {
  companyId: string;
  userId: string;
  documentId: string;
  versionId: string;
};

function readMoney(value: string): Money | undefined {
  const match = /^([A-Z]{3}) (\S+)$/u.exec(value);
  if (!match) return;
  const parsed = money.safeParse({ currency: match[1], amount: match[2] });
  if (parsed.success) return parsed.data;
}

function equalMoney(left: Money, right: Money) {
  return (
    left.currency === right.currency &&
    ExactValue.fromDecimal(left.amount).compare(
      ExactValue.fromDecimal(right.amount),
    ) === 0
  );
}

function ledgerTerms(transaction: Readonly<Record<string, unknown>>) {
  const singleCap = z
    .tuple([
      z.object({
        conversion_right: z.object({
          conversion_mechanism: z.object({ conversion_valuation_cap: money }),
        }),
      }),
    ])
    .safeParse(transaction.conversion_triggers);
  const amount = money.safeParse(transaction.investment_amount);
  return {
    amount: amount.success ? amount.data : undefined,
    valuationCap: singleCap.success
      ? singleCap.data[0].conversion_right.conversion_mechanism
          .conversion_valuation_cap
      : undefined,
  };
}

export function matchReviewedTerms(
  source: Instrument,
  pages: readonly unknown[],
  transaction: Readonly<Record<string, unknown>>,
  invalidInput: string,
): Term[] {
  if (transaction.object_type !== "TX_CONVERTIBLE_ISSUANCE") return [];
  const pageTexts = new Map<number, string>();
  let review: Extract<ReviewResponse, { status: "ready" }> | undefined;
  let incomplete = false;
  let manifest: string | undefined;
  for (const candidate of pages) {
    const parsed = reviewResponseSchema.safeParse(candidate);
    if (
      !parsed.success ||
      !matchesReviewResponse(
        parsed.data,
        { ...source, page: parsed.data.page },
        source,
      ) ||
      !parsed.data.isCurrent
    ) {
      throw new Error(invalidInput);
    }
    const page = parsed.data;
    if (page.status !== "ready") {
      incomplete = true;
      continue;
    }
    const key = JSON.stringify([
      page.pageCount,
      page.proposals,
      page.decisions,
    ]);
    const previousText = pageTexts.get(page.page);
    if (
      (manifest !== undefined && manifest !== key) ||
      (previousText !== undefined && previousText !== page.pageText)
    ) {
      throw new Error(invalidInput);
    }
    manifest = key;
    pageTexts.set(page.page, page.pageText);
    review ??= page;
  }

  if (incomplete || !review) return [];

  const recorded = ledgerTerms(transaction);
  return fields.flatMap((field) => {
    const ledgerValue = recorded[field];
    if (!ledgerValue) return [];
    const citations: TermCitation[] = [];
    let reviewedValue: Money | undefined;
    for (const decision of review.decisions) {
      if (decision.action === "dismiss") continue;
      const proposal = review.proposals[decision.proposalIndex];
      if (proposal.field !== field) continue;
      const { page, start, end } = proposal.source;
      const text = pageTexts.get(page);
      if (text === undefined) return [];

      // A generic amount can refer to a fee or another clause of the instrument.
      if (
        field === "amount" &&
        !purchaseAmountLabel.test(text.slice(0, start))
      ) {
        continue;
      }
      const value = readMoney(decision.reviewedValue);
      if (!value || (reviewedValue && !equalMoney(reviewedValue, value))) {
        return [];
      }
      reviewedValue ??= value;
      citations.push({ decisionId: decision.decisionId, page, start, end });
    }
    if (!reviewedValue || equalMoney(ledgerValue, reviewedValue)) return [];
    return [{ field, ledgerValue, reviewedValue, citations }];
  });
}
