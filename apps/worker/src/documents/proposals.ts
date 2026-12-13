import { z } from "zod";

export const TERM_PROPOSAL_LIMITS = Object.freeze({
  pages: 256,
  pageUnits: 64 * 1024,
  documentUnits: 1024 * 1024,
  proposals: 128,
  quoteUnits: 512,
  responseUnits: 256 * 1024,
});

const dateFields = [
  "effectiveDate",
  "executionDate",
  "expirationDate",
  "renewalDate",
] as const;
const moneyFields = ["amount", "liabilityCap", "valuationCap"] as const;

export const TERM_PROPOSAL_FIELDS = Object.freeze([
  "party",
  ...dateFields,
  ...moneyFields,
  "governingLaw",
  "noticePeriod",
  "renewal",
  "termination",
  "assignment",
  "discount",
] as const);

const pageNumberSchema = z.int().positive();
const pageSchema = z.strictObject({
  page: pageNumberSchema,
  text: z.string().max(TERM_PROPOSAL_LIMITS.pageUnits),
});
const pagesSchema = z.array(pageSchema);
const quoteSchema = z.string().min(1).max(TERM_PROPOSAL_LIMITS.quoteUnits);
const sourceSchema = z.strictObject({
  page: pageNumberSchema,
  start: z.int().nonnegative(),
  end: z.int().positive(),
  quote: quoteSchema,
});
const proposalSchema = z.strictObject({
  field: z.enum(TERM_PROPOSAL_FIELDS),
  value: quoteSchema,
  source: sourceSchema,
});
const responseSchema = z.array(proposalSchema);

export type TermProposalPage = z.infer<typeof pageSchema>;
export type TermProposal = z.infer<typeof proposalSchema>;
type ProposalField = TermProposal["field"];
type Source = TermProposal["source"];

const dates = new Set<ProposalField>(dateFields);
const amounts = new Set<ProposalField>(moneyFields);

export type TermProposalModel = (request: {
  readonly source: "untrusted-document";
  readonly pages: readonly Readonly<TermProposalPage>[];
  readonly allowedFields: typeof TERM_PROPOSAL_FIELDS;
}) => unknown;

const labels = new Map<string, ProposalField>([
  ["party", "party"],
  ["company", "party"],
  ["investor", "party"],
  ["customer", "party"],
  ["supplier", "party"],
  ["licensor", "party"],
  ["licensee", "party"],
  ["date", "executionDate"],
  ["effective date", "effectiveDate"],
  ["execution date", "executionDate"],
  ["signed on", "executionDate"],
  ["expiration date", "expirationDate"],
  ["renewal date", "renewalDate"],
  ["amount", "amount"],
  ["purchase amount", "amount"],
  ["liability cap", "liabilityCap"],
  ["valuation cap", "valuationCap"],
  ["governing law", "governingLaw"],
  ["notice period", "noticePeriod"],
  ["renewal", "renewal"],
  ["termination", "termination"],
  ["assignment", "assignment"],
  ["discount", "discount"],
]);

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
const dateSchema = z.iso.date();

function parsePages(pages: unknown): TermProposalPage[] {
  // Cap collection size before Zod visits its entries.
  if (!Array.isArray(pages) || pages.length > TERM_PROPOSAL_LIMITS.pages) {
    throw new Error("Invalid term proposal pages");
  }
  const parsed = pagesSchema.safeParse(pages);
  if (!parsed.success) throw new Error("Invalid term proposal pages");

  const seen = new Set<number>();
  let totalUnits = 0;
  for (const { page, text } of parsed.data) {
    totalUnits += text.length;
    if (seen.has(page) || totalUnits > TERM_PROPOSAL_LIMITS.documentUnits) {
      throw new Error("Invalid term proposal pages");
    }
    seen.add(page);
  }
  return parsed.data.sort((left, right) => left.page - right.page);
}

function normalizeDate(quote: string): string | undefined {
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
  if (!isoDate.startsWith("0000") && dateSchema.safeParse(isoDate).success) {
    return isoDate;
  }
}

function normalizeMoney(quote: string): string | undefined {
  const amount =
    /^(USD|EUR|GBP|CAD|AUD|JPY)[ \t]+(-?(?:0|[1-9]\d{0,23}|[1-9]\d{0,2}(?:,\d{3}){1,7})(?:\.\d{1,12})?)$/u.exec(
      quote,
    );
  if (amount) return amount[1] + " " + amount[2].replaceAll(",", "");
}

const moneyScale =
  "(?:hundreds?|thousands?|millions?|billions?|trillions?|quadrillions?|quintillions?|k|m|mn|mm|mln|mil|b|bn|bln|bil|t|tn)";
const moneyOperator = String.raw`(?![—―])[\p{Sc}\p{Pd}+−±∓⁺⁻₊₋﹢＋/]`;
const leadingMoneyOperator = new RegExp(
  String.raw`(?:${moneyOperator}|\b(?:plus|minus|positive|negative))$`,
  "iu",
);
const trailingMoneyOperator = new RegExp(
  String.raw`^(?:${moneyOperator}|[%‰‱×÷*^]|[eE][+\-−]?\p{Nd})`,
  "u",
);
const scaledMoney = new RegExp(
  String.raw`^${moneyScale}(?![\p{L}\p{M}\p{N}_])`,
  "iu",
);
const rangeEnd = /^(?:[A-Z]{3}\s+)?(?:[\p{Sc}\p{Pd}+−]\s*){0,2}[.,]?\p{Nd}/u;
const rangeStart = new RegExp(
  String.raw`\p{Nd}(?:\s+${moneyScale})?(?:\s*[—―~]|\s+(?:to|through|up\s+to))$`,
  "iu",
);
const betweenRangeStart = new RegExp(
  String.raw`\bbetween\s+(?:[A-Z]{3}\s+)?(?:[\p{Sc}\p{Pd}+−]\s*){0,2}[.,]?\p{Nd}[\p{Nd}.,]*(?:\s+${moneyScale})?\s+and$`,
  "iu",
);

function hasMoneyBoundaries(text: string, { start, end }: Source): boolean {
  // A sign, multiplier or range endpoint may be separated from the quote by
  // whitespace, including a line break in text converted from a document.
  const before = text.slice(0, start).trimEnd();
  const after = text.slice(end).trimStart();
  // Start with the neighboring token so rejected offline lines do not
  // repeatedly search the entire preceding portion of the page.
  const beforeTail = before.slice(-16);
  if (
    leadingMoneyOperator.test(beforeTail) ||
    (before.endsWith("(") && after.startsWith(")")) ||
    trailingMoneyOperator.test(after) ||
    scaledMoney.test(after) ||
    /^[\p{Zs}\t]+[.,]?\p{Nd}/u.test(text.slice(end))
  ) {
    return false;
  }
  if (
    /(?:[—―~]|\b(?:and|to|through))$/iu.test(beforeTail) &&
    (rangeStart.test(before) || betweenRangeStart.test(before))
  ) {
    return false;
  }

  const join = /^(?:[\p{Pd}−~]|(?:to|through|up\s+to)\b)\s*/iu.exec(after);
  const betweenJoin =
    /\bbetween$/iu.test(beforeTail) && /^and\s+/iu.exec(after);
  const separator = join || betweenJoin;
  return !separator || !rangeEnd.test(after.slice(separator[0].length));
}

function valueFromQuote(
  field: ProposalField,
  quote: string,
): string | undefined {
  if (
    quote.length > TERM_PROPOSAL_LIMITS.quoteUnits ||
    quote.trim() !== quote
  ) {
    return;
  }
  if (dates.has(field)) return normalizeDate(quote);
  if (amounts.has(field)) return normalizeMoney(quote);
  if (/[\p{L}\p{N}]/u.test(quote)) return quote;
}

/** Draft from explicit labels in the offline demo's document text. */
export function extractTermProposals(pages: unknown): TermProposal[] {
  const proposals: TermProposal[] = [];
  for (const { page, text } of parsePages(pages)) {
    for (const line of text.matchAll(/[^\r\n\f\u2028\u2029]+/gu)) {
      const prefix = /^[ \t]*([a-z][a-z ]{0,31})[ \t]*:/iu.exec(line[0]);
      if (!prefix) continue;
      const field = labels.get(prefix[1].trim().toLowerCase());
      if (!field) continue;

      const rawValue = line[0].slice(prefix[0].length).trimStart();
      const quote = rawValue.trimEnd();
      const value = valueFromQuote(field, quote);
      if (value === undefined) continue;

      const start = line.index + line[0].length - rawValue.length;
      const source = { page, start, end: start + quote.length, quote };
      if (amounts.has(field) && !hasScalarBoundaries(text, source, field)) {
        continue;
      }
      proposals.push({ field, value, source });
      if (proposals.length === TERM_PROPOSAL_LIMITS.proposals) return proposals;
    }
  }
  return proposals;
}

function matchesSource(text: string, { start, end, quote }: Source): boolean {
  if (
    end - start !== quote.length ||
    end > text.length ||
    text.slice(start, end) !== quote
  ) {
    return false;
  }
  // Reject offsets inside surrogate pairs even when the quoted half matches the slice.
  return (
    (text.codePointAt(start - 1) ?? 0) <= 0xffff &&
    (text.codePointAt(end - 1) ?? 0) <= 0xffff
  );
}

function hasScalarBoundaries(
  text: string,
  source: Source,
  field: ProposalField,
): boolean {
  const isAmount = amounts.has(field);
  if (!isAmount && !dates.has(field)) return true;

  // A model cannot quote a prefix within a longer date or amount.
  const { start, end } = source;
  const before = text.slice(Math.max(0, start - 2), start);
  const after = text.slice(end, end + 2);
  return (
    !/[\p{L}\p{N}\p{M}\p{Sc}+/−-]$|\d[.,]$/u.test(before) &&
    !/^[\p{L}\p{N}\p{M}\p{Sc}+/−-]|^[.,]\d/u.test(after) &&
    (!isAmount || hasMoneyBoundaries(text, source))
  );
}

function readResponse(
  pages: TermProposalPage[],
  response: unknown,
): TermProposal[] {
  if (
    typeof response !== "string" ||
    response.length > TERM_PROPOSAL_LIMITS.responseUnits
  ) {
    throw new Error("Invalid term proposal response");
  }
  let json: unknown;
  try {
    json = JSON.parse(response);
  } catch {
    throw new Error("Invalid term proposal response");
  }
  if (!Array.isArray(json) || json.length > TERM_PROPOSAL_LIMITS.proposals) {
    throw new Error("Invalid term proposal response");
  }
  const parsed = responseSchema.safeParse(json);
  if (!parsed.success) throw new Error("Invalid term proposal response");

  const pageTexts = new Map(pages.map(({ page, text }) => [page, text]));
  const seen = new Set<string>();
  const proposals: TermProposal[] = [];
  for (const proposal of parsed.data) {
    const { field, value, source } = proposal;
    const text = pageTexts.get(source.page);
    const expected = valueFromQuote(field, source.quote);
    if (
      text === undefined ||
      !matchesSource(text, source) ||
      expected !== value ||
      !hasScalarBoundaries(text, source, field)
    ) {
      throw new Error("Invalid term proposal response");
    }
    const key = [field, source.page, source.start, source.end].join(":");
    if (seen.has(key)) continue;
    seen.add(key);
    proposals.push(proposal);
  }
  return proposals.sort(
    (left, right) =>
      left.source.page - right.source.page ||
      left.source.start - right.source.start ||
      left.source.end - right.source.end,
  );
}

/** Validate a serialized batch against the exact pages read by the caller. */
export function validateTermProposals(
  pages: unknown,
  response: unknown,
): TermProposal[] {
  return readResponse(parsePages(pages), response);
}

/** Give the injected model only an immutable snapshot of the untrusted document and the field set. */
export async function proposeTermsWithModel(
  pages: unknown,
  model: TermProposalModel,
): Promise<TermProposal[]> {
  const snapshot = parsePages(pages);
  if (!snapshot.some(({ text }) => text.trim())) return [];

  let response: unknown;
  try {
    response = await model({
      source: "untrusted-document",
      pages: Object.freeze(snapshot.map((page) => Object.freeze(page))),
      allowedFields: TERM_PROPOSAL_FIELDS,
    });
  } catch {
    throw new Error("Term proposal model failed");
  }
  return readResponse(snapshot, response);
}
