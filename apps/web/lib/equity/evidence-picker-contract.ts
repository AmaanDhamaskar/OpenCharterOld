export type EquityEvidenceReference = {
  documentId: string;
  versionId: string;
  page: number;
};

export type EquityEvidenceChoice = EquityEvidenceReference & {
  title: string;
  versionNumber: number;
};

export type EquityEvidenceChoices = {
  instrument: EquityEvidenceChoice | null;
  consent: EquityEvidenceChoice | null;
};
