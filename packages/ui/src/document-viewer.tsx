"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { Button, Input } from "./controls";

export type DocumentPage = { id: string; text: string; thumbnail?: ReactNode };
export type ExtractedField = {
  id: string;
  label: string;
  value: string;
  pageId: string;
  source: string;
};

export function DocumentViewer({
  title,
  pages,
  fields = [],
  initialPageId,
  initialFieldId,
  renderPage,
}: {
  title: string;
  pages: readonly DocumentPage[];
  fields?: readonly ExtractedField[];
  initialPageId?: string;
  initialFieldId?: string;
  renderPage?: (
    page: DocumentPage,
    focus: { field?: ExtractedField; query: string },
  ) => ReactNode;
}) {
  const [pageId, setPageId] = useState(
    () =>
      fields.find((field) => field.id === initialFieldId)?.pageId ??
      initialPageId ??
      pages[0]?.id,
  );
  const [fieldId, setFieldId] = useState(initialFieldId);
  const [search, setSearch] = useState("");
  const id = useId();
  const query = search.trim();
  const page = pages.find((item) => item.id === pageId) ?? pages[0];
  const field = fields.find(
    (item) => item.id === fieldId && item.pageId === page?.id,
  );
  const matching = query
    ? pages.filter((item) =>
        item.text.toLowerCase().includes(query.toLowerCase()),
      )
    : [];

  function navigate(nextPage: string, nextField?: string) {
    setPageId(nextPage);
    setFieldId(nextField);
  }

  return (
    <section
      className="oc-document"
      data-fields={fields.length > 0}
      aria-labelledby={id}
    >
      <header>
        <h2 id={id}>{title}</h2>
        <label className="oc-field-label">
          Search document
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </header>
      <div className="oc-document-pages">
        {query && (
          <p role="status">
            {matching.length} matching{" "}
            {matching.length === 1 ? "page" : "pages"}
          </p>
        )}
        <nav aria-label={query ? "Matching pages" : "Document pages"}>
          <ol>
            {(query ? matching : pages).map((item) => {
              const number = pages.indexOf(item) + 1;
              return (
                <li key={item.id}>
                  <Button
                    aria-current={item.id === page?.id ? "page" : undefined}
                    onClick={() => navigate(item.id)}
                  >
                    {item.thumbnail && (
                      <span aria-hidden="true">{item.thumbnail}</span>
                    )}{" "}
                    Page {number}
                  </Button>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
      <div
        className="oc-document-page"
        aria-label={page ? `Page ${pages.indexOf(page) + 1}` : undefined}
        role="region"
        tabIndex={0}
      >
        {page ? (
          (renderPage?.(page, { field, query }) ?? (
            <p>{highlight(page.text, field?.source ?? query)}</p>
          ))
        ) : (
          <p>No pages are available.</p>
        )}
      </div>
      {fields.length > 0 && (
        <aside className="oc-document-fields" aria-label="Extracted fields">
          <h3>Extracted fields</h3>
          <ul>
            {fields.map((item) => (
              <li key={item.id}>
                <Button
                  variant="quiet"
                  aria-pressed={field?.id === item.id}
                  disabled={
                    !pages.some((itemPage) => itemPage.id === item.pageId)
                  }
                  onClick={() => navigate(item.pageId, item.id)}
                >
                  {item.label}
                  <span>{item.value}</span>
                </Button>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </section>
  );
}

function highlight(text: string, value: string) {
  const index = value ? text.toLowerCase().indexOf(value.toLowerCase()) : -1;
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + value.length)}</mark>
      {text.slice(index + value.length)}
    </>
  );
}
