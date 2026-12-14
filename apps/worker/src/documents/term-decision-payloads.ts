import {
  openDocumentPayload,
  sealDocumentPayload,
  type DocumentDecisionEncryptionContext,
  type SealedDocumentPayload,
} from "@opencharter/signing";
import { isDeepStrictEqual, types } from "node:util";
import { z } from "zod";
import { normalizeScalar, type ScalarKind } from "./proposals-scalars.ts";
import { TERM_PROPOSAL_LIMITS, type TermProposal } from "./proposals.ts";

const maxPayloadBytes = 16 * 1024;
const maxCiphertextUnits = Math.ceil((maxPayloadBytes * 4) / 3);
// Keep a leading BOM so JSON.parse will reject it.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const decisionText = z
  .string()
  .min(1)
  .refine(
    (text) =>
      text.length <= TERM_PROPOSAL_LIMITS.quoteUnits &&
      !/[\uD800-\uDFFF]/u.test(text),
  );
const humanValue = decisionText.refine((text) =>
  /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u.test(text),
);
const reviewSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("confirm") }),
  z.strictObject({ action: z.literal("correct"), correction: decisionText }),
  z.strictObject({ action: z.literal("dismiss") }),
]);
const payloadSchema = z.strictObject({
  proposal: z.unknown(),
  reviewedValue: decisionText.nullable(),
});
const correctionKinds: Partial<Record<TermProposal["field"], ScalarKind>> = {
  effectiveDate: "date",
  executionDate: "date",
  expirationDate: "date",
  renewalDate: "date",
  amount: "money",
  liabilityCap: "money",
  valuationCap: "money",
};

type OriginalProposal = Readonly<
  Omit<TermProposal, "source"> & { source: Readonly<TermProposal["source"]> }
>;
type TermDecisionPayload = Readonly<{
  proposal: OriginalProposal;
  reviewedValue: string | null;
}>;

export class TermDecisionPayloadError extends Error {
  constructor() {
    super("Invalid document term decision payload");
    this.name = "TermDecisionPayloadError";
  }
}

function originalProposal(
  context: DocumentDecisionEncryptionContext,
  proposals: readonly OriginalProposal[],
): OriginalProposal {
  const { proposalIndex } = context;
  if (
    context.purpose !== "decision" ||
    !Number.isInteger(proposalIndex) ||
    proposalIndex < 0 ||
    proposalIndex >= TERM_PROPOSAL_LIMITS.proposals ||
    !Array.isArray(proposals) ||
    !Object.hasOwn(proposals, proposalIndex)
  ) {
    throw new TermDecisionPayloadError();
  }
  const proposal = proposals[proposalIndex];
  decisionText.parse(proposal.value);
  decisionText.parse(proposal.source.quote);
  return proposal;
}

function validReviewedValue(
  action: DocumentDecisionEncryptionContext["action"],
  proposal: OriginalProposal,
  value: string | null,
): boolean {
  switch (action) {
    case "confirm":
      return value === proposal.value;
    case "dismiss":
      return value === null;
    case "correct": {
      const kind = correctionKinds[proposal.field];
      return (
        value !== null &&
        humanValue.safeParse(value).success &&
        (kind === undefined || normalizeScalar(kind, value) === value)
      );
    }
  }
}

function parseDecisionJson(json: string): unknown {
  const parsed: unknown = JSON.parse(json);
  // A decision has at most three nested objects and no arrays. Inspect the
  // original text for duplicate decoded names and rounded numeric locators.
  const frames: Set<string>[] = [];
  const tokens =
    /("(?:[^"\\]|\\[\s\S])*")([ \t\r\n]*:)?|[{}]|\[|\]|-?(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?/gu;
  for (const [
    token,
    quoted,
    separator,
    whole,
    fraction = "",
    exponent = "0",
  ] of json.matchAll(tokens)) {
    if (token === "{") {
      if (frames.length === 3) throw new TermDecisionPayloadError();
      frames.push(new Set());
    } else if (token === "}") {
      frames.pop();
    } else if (token === "[" || token === "]") {
      throw new TermDecisionPayloadError();
    } else if (separator !== undefined) {
      const keys = frames.at(-1);
      const key = JSON.parse(quoted) as string;
      if (!keys || keys.has(key)) throw new TermDecisionPayloadError();
      keys.add(key);
    } else if (whole !== undefined) {
      // Shift the decimal point before checking that all fractional digits are zero.
      const fractionalDigits = fraction.length - Number(exponent);
      if (
        !Number.isSafeInteger(Number(token)) ||
        (fractionalDigits > 0 &&
          /[1-9]/u.test((whole + fraction).slice(-fractionalDigits)))
      ) {
        throw new TermDecisionPayloadError();
      }
    }
  }
  return parsed;
}

function matchesOriginalProposal(
  stored: unknown,
  original: OriginalProposal,
): boolean {
  if (typeof stored !== "object" || stored === null || !("source" in stored))
    return false;
  const { source } = stored;
  if (typeof source !== "object" || source === null) return false;

  // JSON serialization writes -0 as 0. Align only zero offsets with the
  // verified proposal before comparing every field and locator strictly.
  const offsets = source as Partial<Record<"start" | "end", unknown>>;
  for (const offset of ["start", "end"] as const) {
    if (
      Object.hasOwn(offsets, offset) &&
      offsets[offset] === 0 &&
      original.source[offset] === 0
    ) {
      offsets[offset] = original.source[offset];
    }
  }
  return isDeepStrictEqual(stored, original);
}

/** Seal an explicit review of the proposal at the context index in T50's verified array. */
export function sealTermDecisionPayload(
  companyKey: Uint8Array,
  context: DocumentDecisionEncryptionContext,
  proposals: readonly OriginalProposal[],
  review: unknown,
): SealedDocumentPayload {
  let plaintext: Buffer | undefined;
  try {
    const checked = reviewSchema.parse(review);
    const fields = Reflect.ownKeys(review as object);
    if (
      fields.length !== Object.keys(checked).length ||
      fields.some((field) => !Object.hasOwn(checked, field)) ||
      checked.action !== context.action
    ) {
      throw new TermDecisionPayloadError();
    }
    const proposal = originalProposal(context, proposals);
    let reviewedValue: string | null = null;
    if (checked.action === "confirm") reviewedValue = proposal.value;
    if (checked.action === "correct") reviewedValue = checked.correction;
    if (!validReviewedValue(context.action, proposal, reviewedValue)) {
      throw new TermDecisionPayloadError();
    }
    plaintext = Buffer.from(
      JSON.stringify({ proposal, reviewedValue }),
      "utf8",
    );
    if (plaintext.length > maxPayloadBytes)
      throw new TermDecisionPayloadError();
    return sealDocumentPayload(companyKey, context, plaintext);
  } catch {
    throw new TermDecisionPayloadError();
  } finally {
    plaintext?.fill(0);
  }
}

/** Authenticate a stored decision against T50's verified array for the same exact version. */
export function openTermDecisionPayload(
  companyKey: Uint8Array,
  context: DocumentDecisionEncryptionContext,
  proposals: readonly OriginalProposal[],
  envelope: unknown,
): TermDecisionPayload {
  let plaintext: Buffer | undefined;
  try {
    const proposal = originalProposal(context, proposals);
    if (
      typeof envelope !== "object" ||
      envelope === null ||
      types.isProxy(envelope)
    ) {
      throw new TermDecisionPayloadError();
    }
    // Require the bounded ciphertext before T43 can allocate for base64 decoding.
    const ciphertext: unknown = Object.getOwnPropertyDescriptor(
      envelope,
      "ciphertext",
    )?.value;
    if (
      typeof ciphertext !== "string" ||
      ciphertext.length < 4 ||
      ciphertext.length > maxCiphertextUnits
    ) {
      throw new TermDecisionPayloadError();
    }
    plaintext = openDocumentPayload(companyKey, context, envelope);
    if (plaintext.length > maxPayloadBytes)
      throw new TermDecisionPayloadError();
    const json = parseDecisionJson(utf8.decode(plaintext));
    const data = payloadSchema.parse(json);
    if (
      !isDeepStrictEqual(data, json) ||
      !matchesOriginalProposal(data.proposal, proposal) ||
      !validReviewedValue(context.action, proposal, data.reviewedValue)
    ) {
      throw new TermDecisionPayloadError();
    }
    return { proposal, reviewedValue: data.reviewedValue };
  } catch {
    throw new TermDecisionPayloadError();
  } finally {
    plaintext?.fill(0);
  }
}
