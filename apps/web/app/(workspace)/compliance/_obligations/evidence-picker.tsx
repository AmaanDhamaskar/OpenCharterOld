"use client";

import Link from "next/link";
import {
  PagedSelect,
  type LoadChoices,
} from "../../record/appointments/choices.tsx";
import type {
  Choice,
  Choices,
  EvidenceChoice,
} from "../../record/appointments/inputs.ts";

export type EvidenceSelection = {
  document: Choice | null;
  version: EvidenceChoice | null;
};

export type EvidenceChoiceLoaders = {
  loadDocuments: LoadChoices<Choice>;
  loadVersions: (
    documentId: string,
    cursor?: string,
  ) => Promise<Choices<EvidenceChoice> | null>;
};

export function ComplianceEvidencePicker({
  selection,
  onChoose,
  loadDocuments,
  loadVersions,
}: EvidenceChoiceLoaders & {
  selection: EvidenceSelection;
  onChoose: (selection: EvidenceSelection) => void;
}) {
  const { document, version } = selection;
  return (
    <>
      <PagedSelect
        label="Evidence document"
        wrapOptions
        choice={document}
        load={loadDocuments}
        onChoose={(selected) => onChoose({ document: selected, version: null })}
      />
      {document && (
        <PagedSelect
          key={document.id}
          label="Evidence version"
          required
          choice={version}
          load={(cursor) => loadVersions(document.id, cursor)}
          onChoose={(selected) => onChoose({ document, version: selected })}
        />
      )}
      {version && (
        <Link
          href={version.href}
          prefetch={false}
          target="_blank"
          rel="noopener noreferrer"
          className="w-fit wrap-anywhere text-accent underline underline-offset-2"
        >
          <bdi>{version.linkLabel}</bdi> (opens in a new tab)
        </Link>
      )}
    </>
  );
}
