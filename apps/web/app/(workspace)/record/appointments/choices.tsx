"use client";

import { Button } from "@opencharter/ui";
import { useId, useRef, useState, useTransition } from "react";
import type { Choice, Choices, EvidenceChoice } from "./inputs";

export type LoadChoices<T extends Choice> = (
  cursor?: string,
) => Promise<Choices<T> | null>;

export function PagedSelect<T extends Choice>({
  label,
  choice,
  onChoose,
  load,
  initial,
  required,
}: {
  label: string;
  choice: T | null;
  onChoose: (choice: T | null) => void;
  load: LoadChoices<T>;
  initial?: Choices<T> | null;
  required?: boolean;
}) {
  const id = useId();
  const field = useRef<HTMLSelectElement>(null);
  const [page, setPage] = useState(initial ?? null);
  const [cursor, setCursor] = useState<string>();
  const [error, setError] = useState(initial === null);
  const [pending, startTransition] = useTransition();
  const items = page?.items ?? [];
  const options =
    choice && !items.some((item) => item.id === choice.id)
      ? [choice, ...items]
      : items;

  function browse(after?: string) {
    if (page === null) field.current?.focus();
    startTransition(async () => {
      setError(false);
      try {
        const result = await load(after);
        if (result) {
          setPage(result);
          setCursor(after);
          return;
        }
      } catch {
        // Keep diagnostics out of the form and retain the current selection.
      }
      setError(true);
    });
  }

  return (
    <div className="grid min-w-0 gap-1">
      <label htmlFor={id}>{label}</label>
      <select
        ref={field}
        id={id}
        className="oc-field w-full min-w-0"
        required={required}
        aria-describedby={`${id}-status`}
        value={choice?.id ?? ""}
        onChange={(event) =>
          onChoose(
            options.find((item) => item.id === event.target.value) ?? null,
          )
        }
      >
        <option value="">Choose {label.toLowerCase()}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-1">
        <Button
          variant="quiet"
          hidden={page !== null && !cursor && !page.next}
          aria-disabled={pending || (page !== null && !cursor && !error)}
          onClick={() => {
            if (!pending && (!page || cursor || error)) browse();
          }}
        >
          {page
            ? `First page of ${label.toLowerCase()} choices`
            : `Load ${label.toLowerCase()} choices`}
        </Button>
        {(page?.next || cursor) && (
          <Button
            variant="quiet"
            aria-disabled={pending || !page?.next}
            onClick={() => {
              if (!pending && page?.next) browse(page.next);
            }}
          >
            Next page of {label.toLowerCase()} choices
          </Button>
        )}
      </div>
      <p id={`${id}-status`} role="status" className="text-text-secondary">
        {pending
          ? "Loading choices…"
          : error
            ? "Choices are unavailable. Try loading them again."
            : page && items.length === 0
              ? "No choices on this page."
              : ""}
      </p>
    </div>
  );
}

export function EvidencePicker({
  choice,
  onChoose,
  loadDocuments,
  loadVersions,
}: {
  choice: EvidenceChoice | null;
  onChoose: (choice: EvidenceChoice | null) => void;
  loadDocuments: LoadChoices<Choice>;
  loadVersions: (
    documentId: string,
    cursor?: string,
  ) => Promise<Choices<EvidenceChoice> | null>;
}) {
  const [document, setDocument] = useState<Choice | null>(null);
  return (
    <details className="min-w-0">
      <summary className="cursor-pointer py-2">Evidence (optional)</summary>
      <div className="grid min-w-0 gap-3 border-s border-outline-subtle ps-3">
        <p className="text-text-secondary">
          The selected version will be recorded with this change.
        </p>
        <PagedSelect
          label="Evidence document"
          load={loadDocuments}
          choice={document}
          onChoose={(selected) => {
            setDocument(selected);
            onChoose(null);
          }}
        />
        {document && (
          <PagedSelect
            key={document.id}
            label="Evidence version"
            load={(cursor) => loadVersions(document.id, cursor)}
            choice={choice}
            onChoose={onChoose}
          />
        )}
        {choice && (
          <a
            href={choice.href}
            target="_blank"
            rel="noopener noreferrer"
            className="w-fit wrap-anywhere text-accent underline underline-offset-2"
          >
            <bdi>{choice.label}</bdi> (opens in a new tab)
          </a>
        )}
      </div>
    </details>
  );
}
