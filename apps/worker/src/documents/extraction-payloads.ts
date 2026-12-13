import { MAX_DOCUMENT_PAYLOAD_BYTES } from "@opencharter/signing";
import { isDeepStrictEqual, types } from "node:util";
import { z } from "zod";
import {
  TERM_PROPOSAL_FIELDS,
  TERM_PROPOSAL_LIMITS,
  validateTermProposals,
  type TermProposalPage,
} from "./proposals.ts";
import { parseProposalJson } from "./proposals-json.ts";

const limits = TERM_PROPOSAL_LIMITS;
const textMetadata = z.strictObject({
  page_count: z.int().min(1).max(limits.pages),
  text_status: z.enum(["text", "scanned"]),
});
const extractionMetadata = textMetadata
  .extend({ proposal_count: z.int().min(0).max(limits.proposals) })
  .refine(
    ({ text_status, proposal_count }) =>
      text_status === "text" || proposal_count === 0,
  );
type TextMetadata = z.infer<typeof textMetadata>;
type ExtractionMetadata = z.infer<typeof extractionMetadata>;

const pageShape = z.strictObject({
  page: z.int().positive(),
  text: z.string().refine((text) => text.length <= limits.pageUnits),
});
const quoteShape = z
  .string()
  .min(1)
  .refine((text) => text.length <= limits.quoteUnits);
// Bound serialization and reject unexpected keys before JSON.stringify can omit them.
const proposalShapes = z.array(
  z.strictObject({
    field: z.enum(TERM_PROPOSAL_FIELDS),
    value: quoteShape,
    source: z.strictObject({
      page: z.int().positive(),
      start: z.int().nonnegative(),
      end: z.int().positive(),
      quote: quoteShape,
    }),
  }),
);

// Preserve a leading BOM so the JSON parser rejects it instead of dropping bytes.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const maxProposalBytes = 3 * limits.responseUnits;
const loneSurrogate = /[\uD800-\uDFFF]/u;

export class ExtractionPayloadError extends Error {
  constructor() {
    super("Invalid document extraction payload");
    this.name = "ExtractionPayloadError";
  }
}

function decodeJson(bytes: Uint8Array, maximum: number): string {
  if (!types.isUint8Array(bytes)) throw new ExtractionPayloadError();
  const prototype = Uint8Array.prototype;
  const length = Reflect.get(prototype, "byteLength", bytes) as number;
  if (
    length === 0 ||
    length > maximum ||
    types.isSharedArrayBuffer(Reflect.get(prototype, "buffer", bytes))
  ) {
    throw new ExtractionPayloadError();
  }
  return utf8.decode(bytes);
}

function validatePages(input: unknown, metadata: TextMetadata) {
  if (!Array.isArray(input) || input.length !== metadata.page_count) {
    throw new ExtractionPayloadError();
  }

  let units = 0;
  let hasText = false;
  const pages = [];
  for (let index = 0; index < input.length; index++) {
    const page = pageShape.parse(input[index]);
    units += page.text.length;
    if (
      page.page !== index + 1 ||
      units > limits.documentUnits ||
      loneSurrogate.test(page.text)
    ) {
      throw new ExtractionPayloadError();
    }
    hasText ||= page.text.trim().length > 0;
    pages.push(Object.freeze(page));
  }
  if (hasText !== (metadata.text_status === "text")) {
    throw new ExtractionPayloadError();
  }
  return Object.freeze(pages);
}

function validateProposalPayload(
  pages: readonly Readonly<TermProposalPage>[],
  response: string,
  count: number,
) {
  if (
    response.length > limits.responseUnits ||
    (count === 0 && response !== "[]")
  ) {
    throw new ExtractionPayloadError();
  }

  // T04 sorts and deduplicates model output. An immutable result must already
  // match that ordering and contain every entry at its original index.
  const proposals = validateTermProposals(pages, response);
  if (
    proposals.length !== count ||
    !isDeepStrictEqual(parseProposalJson(response), proposals)
  ) {
    throw new ExtractionPayloadError();
  }
  return proposals;
}

/** Validate the converter output and original proposals before sealing derivatives. */
export function serializeExtractionPayloads(
  pages: unknown,
  proposals: unknown,
  textStatus: TextMetadata["text_status"],
) {
  try {
    if (!Array.isArray(pages) || !Array.isArray(proposals)) {
      throw new ExtractionPayloadError();
    }
    const metadata = extractionMetadata.parse({
      text_status: textStatus,
      page_count: pages.length,
      proposal_count: proposals.length,
    });
    const validatedPages = validatePages(pages, metadata);
    const pageJson = JSON.stringify(validatedPages);
    const proposalJson = JSON.stringify(proposalShapes.parse(proposals));
    validateProposalPayload(
      validatedPages,
      proposalJson,
      metadata.proposal_count,
    );
    if (Buffer.byteLength(pageJson) > MAX_DOCUMENT_PAYLOAD_BYTES) {
      throw new ExtractionPayloadError();
    }
    return {
      metadata: Object.freeze(metadata),
      textBytes: Buffer.from(pageJson, "utf8"),
      suggestionsBytes: Buffer.from(proposalJson, "utf8"),
    };
  } catch {
    throw new ExtractionPayloadError();
  }
}

/** Read only the authenticated text derivative for its exact version. */
export function readExtractionText(bytes: Uint8Array, metadata: TextMetadata) {
  try {
    const checked = textMetadata.parse(metadata);
    const json = decodeJson(bytes, MAX_DOCUMENT_PAYLOAD_BYTES);
    return validatePages(parseProposalJson(json), checked);
  } catch {
    throw new ExtractionPayloadError();
  }
}

/** Read authenticated text and suggestions for the same exact version. */
export function readExtractionPayloads(
  textBytes: Uint8Array,
  suggestionsBytes: Uint8Array,
  metadata: ExtractionMetadata,
) {
  try {
    const { proposal_count, ...text } = extractionMetadata.parse(metadata);
    const response = decodeJson(suggestionsBytes, maxProposalBytes);
    const pages = readExtractionText(textBytes, text);
    const proposals = validateProposalPayload(pages, response, proposal_count);
    return Object.freeze({
      pages,
      proposals: Object.freeze(
        proposals.map((proposal) =>
          Object.freeze({
            ...proposal,
            source: Object.freeze(proposal.source),
          }),
        ),
      ),
    });
  } catch {
    throw new ExtractionPayloadError();
  }
}
