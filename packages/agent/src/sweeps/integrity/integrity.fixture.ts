const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
export const scope = {
  companyId: id("1"),
  userId: id("2"),
  membershipId: id("3"),
  membershipUpdatedAt: "2026-01-02T01:02:03.123456Z",
  revision: "1",
};
export const instrument = {
  document_id: id("10"),
  document_version_id: id("11"),
};
export const consent = { document_id: id("12"), document_version_id: id("13") };
export const rowId = id("14");
export const secondRowId = id("15");
export const signatureEvidenceId = id("16");

const issuer = {
  id: "fictional-issuer",
  object_type: "ISSUER",
  legal_name: "Fictional Issuer",
  country_of_formation: "US",
  formation_date: "2026-01-01",
};
const holder = {
  id: "fictional-holder",
  object_type: "STAKEHOLDER",
  stakeholder_type: "INSTITUTION",
  name: { legal_name: "Fictional Holder" },
};
const issuance = {
  id: "fictional-issuance",
  object_type: "TX_CONVERTIBLE_ISSUANCE",
  security_id: "fictional-security",
  custom_id: "SAFE-1",
  stakeholder_id: holder.id,
  date: "2026-01-02",
  security_law_exemptions: [],
  convertible_type: "SAFE",
  investment_amount: { amount: "9007199254740993.05", currency: "USD" },
  seniority: 2,
  conversion_triggers: [
    {
      type: "AUTOMATIC_ON_CONDITION",
      trigger_id: "fictional-trigger",
      trigger_condition: "Closing of the next priced equity financing",
      conversion_right: {
        type: "CONVERTIBLE_CONVERSION_RIGHT",
        converts_to_future_round: true,
        conversion_mechanism: {
          type: "SAFE_CONVERSION",
          conversion_mfn: false,
          conversion_timing: "POST_MONEY",
          conversion_valuation_cap: { amount: "4000000", currency: "USD" },
        },
      },
    },
  ],
};
const second = {
  ...issuance,
  id: "fictional-second-issuance",
  security_id: "fictional-second-security",
  custom_id: "SAFE-2",
};

export function scan(multiple = false) {
  const records = multiple
    ? [issuer, holder, issuance, second]
    : [issuer, holder, issuance];
  const objects = records.map((payload, index) => ({
    company_id: scope.companyId,
    id: [id("17"), id("18"), rowId, secondRowId][index],
    ledger_revision: scope.revision,
    position: index + 1,
    ocf_id: payload.id,
    object_type: payload.object_type,
    payload,
  }));
  const postedEvidence = objects.slice(2).map((row) => ({
    transaction_row_id: row.id,
    transaction_id: row.ocf_id,
    instrument: { ...instrument } as typeof instrument | null,
    consent: null as typeof consent | null,
  }));
  return {
    scope: { ...scope },
    ledger: {
      selection: { ...scope, role: "member", workspaceScopes: ["equity"] },
      snapshot: {
        companyId: scope.companyId,
        revision: scope.revision,
        objects,
        postedEvidence,
      },
    },
    vaultSources: [] as unknown[],
  };
}

export function reviewPage(
  lines: readonly {
    field: "amount" | "valuationCap";
    label: string;
    value: string;
    action?: "confirm" | "correct" | "dismiss";
    correction?: string;
  }[],
  separator = "\n",
) {
  let pageText = "";
  const proposals = lines.map(({ field, label, value }) => {
    const start = pageText.length + label.length + 2;
    pageText += `${label}: ${value}${separator}`;
    return {
      field,
      value,
      source: { page: 1, start, end: start + value.length, quote: value },
    };
  });
  return {
    companyId: scope.companyId,
    userId: scope.userId,
    documentId: instrument.document_id,
    versionId: instrument.document_version_id,
    page: 1,
    isCurrent: true,
    status: "ready",
    pageText,
    hasPdf: true,
    pageCount: 1,
    proposalCount: proposals.length,
    proposals,
    decisions: lines.map(
      ({ action = "confirm", value, correction }, index) => ({
        decisionId: id(String(20 + index)),
        actorId: scope.userId,
        createdAt: scope.membershipUpdatedAt,
        proposalIndex: index,
        action,
        reviewedValue: action === "dismiss" ? null : (correction ?? value),
      }),
    ),
  };
}

export function source(reviewPages: unknown[] = []) {
  return {
    ...scope,
    documentId: instrument.document_id,
    versionId: instrument.document_version_id,
    workspace: "equity",
    privileged: false,
    sealed: false,
    current: true,
    signature: null,
    reviewPages,
  };
}
