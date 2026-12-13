import { pdf } from "./conversion-fixtures.ts";

export type LumenAgreementVersion = 1 | 2;

export const lumenAgreementFilenames = {
  1: "lumen-labs-calibration-agreement-v1.pdf",
  2: "lumen-labs-calibration-agreement-v2.pdf",
} as const;

export const lumenAgreementSearchPhrase = "violet lantern calibration";
export const lumenPrivilegedMemoSearchMarker = "cobalt sundial memorandum";
export const lumenPrivilegedMemoFilename = "lumen-labs-privilege-test-memo.pdf";

export function createLumenAgreementPdf(
  version: LumenAgreementVersion,
): Buffer {
  const purchaseAmount = version === 1 ? "USD 12,450.75" : "USD 14,625.50";
  return pdf([
    [
      "Fictional demo - Calibration services agreement",
      "Company: Lumen Labs, Inc.",
      "Supplier: Indigo Lantern Calibration Co.",
      "Effective Date: March 14, 2026",
      "Purchase Amount: " + purchaseAmount,
      "Scope and payment",
      "The supplier will complete violet lantern calibration for twelve bench sensors.",
      "The supplier will deliver a report with serial numbers and test results.",
      "The company will pay within 15 days of accepting the report and receiving an invoice.",
      "Planning example: 30 calendar days after written notice",
    ].join("\n"),
    [
      "Fictional demo - Notices and signatures",
      "Delivery example: 30 calendar days after written notice",
      "Notice Period: 30 calendar days after written notice",
      "Either party may request a scheduling change by written notice.",
      "Termination: Either party may terminate for uncured material breach.",
      "Governing Law: Delaware",
      "Simulated signatures for this fictional demonstration",
      "Lumen Labs, Inc. - /s/ Elin Raymere - Chief Operating Officer",
      "Indigo Lantern Calibration Co. - /s/ Ivo Wickfern - Service Director",
      "Signed on: March 10, 2026",
    ].join("\n"),
  ]);
}

export function createLumenPrivilegedMemoPdf(): Buffer {
  return pdf([
    [
      "Fictional privileged Legal memo - Lumen Labs, Inc.",
      "The violet lantern calibration schedule is the subject of this mock Legal review.",
      "Internal reference: cobalt sundial memorandum",
    ].join("\n"),
  ]);
}

// Independently authored expectations for the literal PDF text and normalized proposals.
// Occurrences are one-based within the specified page.
const partiesAndEffectiveDate = [
  {
    label: "Company",
    field: "party",
    value: "Lumen Labs, Inc.",
    page: 1,
    quote: "Lumen Labs, Inc.",
    occurrence: 1,
  },
  {
    label: "Supplier",
    field: "party",
    value: "Indigo Lantern Calibration Co.",
    page: 1,
    quote: "Indigo Lantern Calibration Co.",
    occurrence: 1,
  },
  {
    label: "Effective Date",
    field: "effectiveDate",
    value: "2026-03-14",
    page: 1,
    quote: "March 14, 2026",
    occurrence: 1,
  },
] as const;

const closingTerms = [
  {
    label: "Notice Period",
    field: "noticePeriod",
    value: "30 calendar days after written notice",
    page: 2,
    quote: "30 calendar days after written notice",
    occurrence: 2,
  },
  {
    label: "Termination",
    field: "termination",
    value: "Either party may terminate for uncured material breach.",
    page: 2,
    quote: "Either party may terminate for uncured material breach.",
    occurrence: 1,
  },
  {
    label: "Governing Law",
    field: "governingLaw",
    value: "Delaware",
    page: 2,
    quote: "Delaware",
    occurrence: 1,
  },
  {
    label: "Signed on",
    field: "executionDate",
    value: "2026-03-10",
    page: 2,
    quote: "March 10, 2026",
    occurrence: 1,
  },
] as const;

export const lumenAgreementExpectations = {
  1: [
    ...partiesAndEffectiveDate,
    {
      label: "Purchase Amount",
      field: "amount",
      value: "USD 12450.75",
      page: 1,
      quote: "USD 12,450.75",
      occurrence: 1,
    },
    ...closingTerms,
  ],
  2: [
    ...partiesAndEffectiveDate,
    {
      label: "Purchase Amount",
      field: "amount",
      value: "USD 14625.50",
      page: 1,
      quote: "USD 14,625.50",
      occurrence: 1,
    },
    ...closingTerms,
  ],
} as const;
