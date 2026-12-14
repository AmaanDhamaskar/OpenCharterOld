"use client";

import Link from "next/link";
import { useId, useState } from "react";
import {
  PagedSelect,
  type LoadChoices,
} from "../../record/appointments/choices";
import type {
  Choice,
  Choices,
  EvidenceChoice,
} from "../../record/appointments/inputs";
import { ObligationForm, type WriteObligation } from "./form";
import { obligationPath } from "./model";

export function CloseObligation({
  id,
  title,
  closeAction,
  loadDocuments,
  loadVersions,
}: {
  id: string;
  title: string;
  closeAction: WriteObligation;
  loadDocuments: LoadChoices<Choice>;
  loadVersions: (
    documentId: string,
    cursor?: string,
  ) => Promise<Choices<EvidenceChoice> | null>;
}) {
  const errorId = useId();
  const [displayedTitle] = useState(title);
  const [document, setDocument] = useState<Choice | null>(null);
  const [version, setVersion] = useState<EvidenceChoice | null>(null);
  return (
    <ObligationForm
      submitLabel="Complete obligation"
      backHref={obligationPath(id)}
      reloadLabel="Reload obligation"
      writeAction={closeAction}
      mode="close"
      disabled={!document || !version}
    >
      {(errors) => {
        const hasError = Boolean(errors.documentId || errors.versionId);
        return (
          <>
            <p className="wrap-anywhere font-semibold">
              <bdi>{displayedTitle}</bdi>
            </p>
            <p className="text-text-secondary">
              Completing this obligation permanently records the selected
              Compliance document version as evidence.
            </p>
            <div
              className="grid gap-4"
              role="group"
              aria-label="Completion evidence"
              aria-invalid={hasError || undefined}
              aria-describedby={hasError ? errorId : undefined}
              tabIndex={hasError ? -1 : undefined}
            >
              <PagedSelect
                label="Evidence document"
                wrapOptions
                choice={document}
                load={loadDocuments}
                onChoose={(selected) => {
                  setDocument(selected);
                  setVersion(null);
                }}
              />
              {document && (
                <PagedSelect
                  key={document.id}
                  label="Evidence version"
                  required
                  choice={version}
                  load={(cursor) => loadVersions(document.id, cursor)}
                  onChoose={setVersion}
                />
              )}
              {hasError && (
                <div id={errorId} className="text-danger">
                  {errors.documentId && <p>{errors.documentId}</p>}
                  {errors.versionId && <p>{errors.versionId}</p>}
                </div>
              )}
            </div>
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
            <input type="hidden" name="documentId" value={document?.id ?? ""} />
            <input type="hidden" name="versionId" value={version?.id ?? ""} />
          </>
        );
      }}
    </ObligationForm>
  );
}
