"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Input } from "./controls";

export type DocumentSourceSpan = {
  page: number;
  start: number;
  end: number;
  quote: string;
};

export function SinglePageDocumentViewer({
  title,
  page,
  pageCount,
  loadedPage,
  onPageChange,
  selection,
  focusSelection = true,
  focusRequest,
  fields,
}: {
  title: string;
  page: number;
  pageCount: number;
  loadedPage: { page: number; text: string } | null;
  onPageChange: (page: number) => void;
  selection?: DocumentSourceSpan | null;
  focusSelection?: boolean;
  focusRequest?: number;
  fields?: ReactNode;
}) {
  const titleId = useId();
  const [search, setSearch] = useState("");
  const text = loadedPage?.page === page ? loadedPage.text : null;
  const hasText = text !== null && text.trim().length > 0;
  const query = search.trim();
  const citation =
    hasText && selection?.page === page && isExactSpan(text, selection)
      ? selection
      : undefined;
  const hasFields = Boolean(fields);

  return (
    <section
      className="oc-document oc-document-single"
      data-fields={hasFields}
      aria-labelledby={titleId}
    >
      <div className="oc-document-layout">
        <header>
          <h2 id={titleId}>{title}</h2>
          <nav className="oc-document-navigation" aria-label="Document pages">
            <p role="status">
              Page {page} of {pageCount}
            </p>
            <Button
              aria-disabled={page <= 1}
              onClick={() => {
                if (page > 1) onPageChange(page - 1);
              }}
            >
              Previous page
            </Button>
            <Button
              aria-disabled={page >= pageCount}
              onClick={() => {
                if (page < pageCount) onPageChange(page + 1);
              }}
            >
              Next page
            </Button>
          </nav>
          <label className="oc-field-label">
            Search this page
            <Input
              type="search"
              value={search}
              disabled={!hasText}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div role="status">
            {hasText &&
              query &&
              (text.toLowerCase().includes(query.toLowerCase())
                ? "Match found on this page."
                : "No matches on this page.")}
          </div>
        </header>
        <div
          className="oc-document-page"
          aria-label={`Page ${page}`}
          role="region"
          tabIndex={0}
        >
          {hasText ? (
            <p>
              {citation ? (
                <FocusedCitation
                  text={text}
                  span={citation}
                  focusSelection={focusSelection}
                  focusRequest={focusRequest}
                />
              ) : (
                text
              )}
            </p>
          ) : (
            <p role="status">
              {text === null
                ? "Page text is unavailable."
                : "This page has no extracted text."}
            </p>
          )}
        </div>
        {hasFields && (
          <aside className="oc-document-fields" aria-label="Extracted fields">
            <h3>Extracted fields</h3>
            {fields}
          </aside>
        )}
      </div>
    </section>
  );
}

function isExactSpan(text: string, { start, end, quote }: DocumentSourceSpan) {
  return (
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    start < end &&
    end <= text.length &&
    typeof quote === "string" &&
    quote.trim().length > 0 &&
    !/[\uD800-\uDFFF]/u.test(quote) &&
    text.slice(start, end) === quote
  );
}

function FocusedCitation({
  text,
  span: { page, start, end, quote },
  focusSelection,
  focusRequest,
}: {
  text: string;
  span: DocumentSourceSpan;
  focusSelection: boolean;
  focusRequest: number | undefined;
}) {
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focusSelection) return;
    mark.current?.focus({ preventScroll: true });
    mark.current?.scrollIntoView({ block: "nearest" });
  }, [page, start, end, quote, focusSelection, focusRequest]);

  return (
    <>
      {text.slice(0, start)}
      <mark ref={mark} tabIndex={-1}>
        {quote}
      </mark>
      {text.slice(end)}
    </>
  );
}
