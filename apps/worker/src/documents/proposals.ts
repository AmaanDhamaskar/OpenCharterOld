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

const currencyCodes = "USD|EUR|GBP|CAD|AUD|JPY";
const moneyQuote = new RegExp(
  String.raw`^(${currencyCodes})[ \t]+(-?(?:0|[1-9]\d{0,23}|[1-9]\d{0,2}(?:,\d{3}){1,7})(?:\.\d{1,12})?)$`,
  "u",
);

function normalizeMoney(quote: string): string | undefined {
  const amount = moneyQuote.exec(quote);
  if (amount) return amount[1] + " " + amount[2].replaceAll(",", "");
}

const moneyScale =
  "(?:hundreds?|thousands?|millions?|billions?|trillions?|quadrillions?|quintillions?|k|m|mn|mm|mln|mil|b|bn|bln|bil|t|tn)";
const moneyOperator = String.raw`[\p{Sc}+±∓⁺⁻₊₋﹢＋/]`;
const leadingMoneyOperator = new RegExp(
  String.raw`(?:${moneyOperator}|(?![—―])[\p{Pd}−]|\b(?:plus|minus|positive|negative))$`,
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

// These patterns recognize potential endpoints, including unsupported values
// such as currency symbols, short dates and scaled amounts.
const currency = String.raw`(?:[A-Za-z]{0,3}\p{Sc}|(?i:${currencyCodes})|[A-Z]{3})`;
const sign = String.raw`[\p{Pd}+−±∓]`;
const moneyEndpoint = String.raw`(?:\(\s*)?(?:${sign}\s*)?(?:${currency}\s*)?(?:${sign}\s*)?[.,]?\p{Nd}+(?:[.,]\p{Nd}+)*(?:\s*(?i:${moneyScale}))?(?:\s*${currency})?(?:\s*\))?`;
const dateNumber = String.raw`\p{Nd}+(?:[./-]\p{Nd}+)*`;
const monthName = `(?i:${months.map((month) => `(?:${month}|${month.slice(0, 3)})`).join("|")}|sept)`;
const dateEndpoint = String.raw`(?:${monthName}\.?\s*${dateNumber}(?:,\s*${dateNumber})?|${dateNumber}(?:\s*${monthName}\.?(?:\s*${dateNumber})?)?)`;

function rangePatterns(endpoint: string) {
  // Invisible formatting can disappear between a connector and its endpoint.
  // Require endpoint syntax on the other side to recognize the connector.
  const join = String.raw`(?:[\p{Pd}−~]|(?i:to|through|until|up\s*to))`;
  return {
    next: new RegExp(String.raw`^${join}\s*${endpoint}`, "u"),
    previous: new RegExp(String.raw`(?<=${endpoint}\s*${join})`, "uy"),
    betweenNext: new RegExp(String.raw`^(?i:and)\s*${endpoint}`, "u"),
    betweenPrevious: new RegExp(
      String.raw`(?<=\b(?i:between)\s*${endpoint}\s*(?i:and))`,
      "uy",
    ),
  };
}

const moneyRanges = rangePatterns(moneyEndpoint);
const dateRanges = rangePatterns(dateEndpoint);

function hasRangeContext(
  before: string,
  after: string,
  { next, previous, betweenNext, betweenPrevious }: typeof moneyRanges,
): boolean {
  // Sticky lookbehind checks only for an endpoint next to the connector.
  previous.lastIndex = before.length;
  betweenPrevious.lastIndex = before.length;
  return (
    next.test(after) ||
    previous.test(before) ||
    betweenPrevious.test(before) ||
    (/\bbetween$/iu.test(before.slice(-8)) && betweenNext.test(after))
  );
}

type BoundaryPage = { text: string; offsets?: Uint32Array };

function scalarBoundaryPage(text: string): BoundaryPage {
  const invisible = /\p{Default_Ignorable_Code_Point}/u;
  if (!invisible.test(text)) return { text };

  // Ignore invisible formatting only for boundary checks. Source ranges and
  // quotes always refer to the original text, and never split a code point.
  const offsets = new Uint32Array(text.length + 1);
  let original = 0;
  let visible = 0;
  for (const point of text) {
    offsets[original] = visible;
    if (!invisible.test(point)) visible += point.length;
    original += point.length;
  }
  offsets[original] = visible;
  return {
    text: text.replace(/\p{Default_Ignorable_Code_Point}+/gu, ""),
    offsets,
  };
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
    const boundaryPage = scalarBoundaryPage(text);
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
      if (!hasScalarBoundaries(boundaryPage, source, field)) continue;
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
  { text, offsets }: BoundaryPage,
  { start, end }: Source,
  field: ProposalField,
): boolean {
  const isAmount = amounts.has(field);
  if (!isAmount && !dates.has(field)) return true;

  const left = offsets?.[start] ?? start;
  const right = offsets?.[end] ?? end;
  const before = text.slice(0, left);
  const after = text.slice(right);
  // Reject a slice inside a token before looking for separated continuations.
  if (
    /[\p{L}\p{N}\p{M}\p{Sc}+/−-]$|\p{Nd}[.,]$/u.test(before.slice(-3)) ||
    /^(?:[\p{L}\p{N}\p{M}\p{Sc}+/−-]|[.,]\p{Nd})/u.test(after)
  ) {
    return false;
  }

  const prefix = before.trimEnd();
  const suffix = after.trimStart();
  if (hasRangeContext(prefix, suffix, isAmount ? moneyRanges : dateRanges)) {
    return false;
  }
  return (
    !isAmount ||
    !(
      leadingMoneyOperator.test(prefix.slice(-16)) ||
      (prefix.endsWith("(") && suffix.startsWith(")")) ||
      trailingMoneyOperator.test(suffix) ||
      scaledMoney.test(suffix) ||
      /^[\p{Zs}\t]+[.,]?\p{Nd}/u.test(after)
    )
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

  const pageTexts = new Map(
    pages.map(({ page, text }) => [
      page,
      { text, boundary: scalarBoundaryPage(text) },
    ]),
  );
  const seen = new Set<string>();
  const proposals: TermProposal[] = [];
  for (const proposal of parsed.data) {
    const { field, value, source } = proposal;
    const page = pageTexts.get(source.page);
    const expected = valueFromQuote(field, source.quote);
    if (
      page === undefined ||
      !matchesSource(page.text, source) ||
      expected !== value ||
      !hasScalarBoundaries(page.boundary, source, field)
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
