import { z } from "zod";
import { parseProposalJson } from "./proposals-json.ts";
import {
  hasScalarBoundaries,
  normalizeScalar,
  scalarPage,
} from "./proposals-scalars.ts";
import type { ScalarKind } from "./proposals-scalars.ts";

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
  text: z
    .string()
    .refine((text) => text.length <= TERM_PROPOSAL_LIMITS.pageUnits),
});
const pagesSchema = z.array(pageSchema);
const quoteSchema = z
  .string()
  .min(1)
  .refine((text) => text.length <= TERM_PROPOSAL_LIMITS.quoteUnits);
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

function scalarKind(field: ProposalField): ScalarKind | undefined {
  if (dates.has(field)) return "date";
  if (amounts.has(field)) return "money";
}

function valueFromQuote(
  quote: string,
  kind: ScalarKind | undefined,
): string | undefined {
  if (
    quote.length > TERM_PROPOSAL_LIMITS.quoteUnits ||
    quote.trim() !== quote
  ) {
    return;
  }
  if (kind) return normalizeScalar(kind, quote);
  if (/[\p{L}\p{N}]/u.test(quote)) return quote;
}

/** Draft from explicit labels in the offline demo's document text. */
export function extractTermProposals(pages: unknown): TermProposal[] {
  const proposals: TermProposal[] = [];
  for (const { page, text } of parsePages(pages)) {
    let boundaryPage: ReturnType<typeof scalarPage> | undefined;
    for (const line of text.matchAll(/[^\r\n\f\u2028\u2029]+/gu)) {
      // Vertical tab and next line delimit scalar labels and values only.
      for (const segment of line[0].matchAll(/[^\v\u0085]+/gu)) {
        const prefix = /^[ \t]*([a-z][a-z ]{0,31})[ \t]*:/iu.exec(segment[0]);
        if (!prefix) continue;
        const field = labels.get(prefix[1].trim().toLowerCase());
        if (!field) continue;

        const kind = scalarKind(field);
        if (!kind && segment.index !== 0) continue;
        const content = kind ? segment[0] : line[0];
        const rawValue = content.slice(prefix[0].length).trimStart();
        const quote = rawValue.trimEnd();
        const value = valueFromQuote(quote, kind);
        if (value === undefined) continue;

        const start =
          line.index + segment.index + content.length - rawValue.length;
        const source = { page, start, end: start + quote.length, quote };
        if (
          kind &&
          !hasScalarBoundaries(
            (boundaryPage ??= scalarPage(text)),
            source,
            kind,
          )
        )
          continue;
        proposals.push({ field, value, source });
        if (proposals.length === TERM_PROPOSAL_LIMITS.proposals)
          return proposals;
      }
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
    json = parseProposalJson(response);
  } catch {
    throw new Error("Invalid term proposal response");
  }
  if (!Array.isArray(json) || json.length > TERM_PROPOSAL_LIMITS.proposals) {
    throw new Error("Invalid term proposal response");
  }
  const parsed = responseSchema.safeParse(json);
  if (!parsed.success) throw new Error("Invalid term proposal response");

  const pageTexts = new Map(pages.map(({ page, text }) => [page, text]));
  const boundaryPages = new Map<number, ReturnType<typeof scalarPage>>();
  const seen = new Set<string>();
  const proposals: TermProposal[] = [];
  for (const proposal of parsed.data) {
    const { field, value, source } = proposal;
    const text = pageTexts.get(source.page);
    const kind = scalarKind(field);
    const expected = valueFromQuote(source.quote, kind);
    if (
      text === undefined ||
      !matchesSource(text, source) ||
      expected !== value
    ) {
      throw new Error("Invalid term proposal response");
    }
    if (kind) {
      let boundary = boundaryPages.get(source.page);
      if (!boundary) {
        boundary = scalarPage(text);
        boundaryPages.set(source.page, boundary);
      }
      if (!hasScalarBoundaries(boundary, source, kind)) {
        throw new Error("Invalid term proposal response");
      }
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
