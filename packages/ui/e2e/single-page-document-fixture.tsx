import { useState } from "react";
import { Button, SinglePageDocumentViewer } from "../src";
import type { DocumentSourceSpan } from "../src";

const quote = "Notice due";
const prefix = `🚀 ${quote} after review.\nSupplement says `;
const text = `${prefix}${quote} in writing. <em>Fictional</em>\n${"x".repeat(180)}`;
const second = {
  page: 3,
  start: prefix.length,
  end: prefix.length + quote.length,
  quote,
};
const first = { ...second, start: 3, end: 3 + quote.length };
const fixturePages = new Map([
  [1, "Meeting agenda"],
  [2, " \n  "],
  [3, text],
  [4, `${prefix}${quote} when signed.`],
]);
const invalidSelections: Record<string, DocumentSourceSpan> = {
  "Wrong page": { ...second, page: 4 },
  "Negative start": { ...second, start: -1 },
  "Fractional start": { ...second, start: second.start + 0.5 },
  "End beyond text": {
    ...second,
    start: text.length - 1,
    end: text.length + 1,
    quote: "x",
  },
  "Reversed offsets": { ...second, start: second.end, end: second.start },
  "Empty span": { ...second, end: second.start, quote: "" },
  "Wrong quote": { ...second, quote: quote.toLowerCase() },
  "Split surrogate": { ...second, start: 0, end: 1, quote: text.slice(0, 1) },
};

export function SinglePageDocumentFixture() {
  const [page, setPage] = useState(3);
  const [loadedPage, setLoadedPage] = useState<{
    page: number;
    text: string;
  } | null>({ page: 3, text });
  const [selection, setSelection] = useState<DocumentSourceSpan | null>(null);
  const [focusSelection, setFocusSelection] = useState<boolean>();
  const [focusRequest, setFocusRequest] = useState(0);
  const [requests, setRequests] = useState(0);

  function showCitation(span: DocumentSourceSpan, focus?: boolean) {
    setSelection(span);
    setFocusSelection(focus);
    setFocusRequest((request) => request + 1);
  }

  return (
    <main className="p-4">
      <SinglePageDocumentViewer
        title="Fictional consent review"
        page={page}
        pageCount={5}
        loadedPage={loadedPage}
        onPageChange={(target) => {
          setRequests((count) => count + 1);
          setPage(target);
        }}
        selection={selection}
        focusSelection={focusSelection}
        focusRequest={focusRequest}
        fields={
          <>
            <Button onClick={() => showCitation(first)}>First notice</Button>
            <Button onClick={() => showCitation(second)}>Second notice</Button>
            <label className="oc-field-label">
              Invalid citation fixture
              <select
                className="min-w-0"
                onChange={(event) =>
                  setSelection(invalidSelections[event.target.value] ?? null)
                }
              >
                <option value="">Choose a citation</option>
                {Object.keys(invalidSelections).map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </label>
          </>
        }
      />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => showCitation(second, false)}>
          Highlight in place
        </Button>
        <Button
          onClick={() => {
            const pageText = fixturePages.get(page);
            setLoadedPage(
              pageText === undefined ? null : { page, text: pageText },
            );
          }}
        >
          Complete page read
        </Button>
        <Button
          onClick={() => setLoadedPage({ page, text: "Notice due elsewhere." })}
        >
          Replace page text
        </Button>
        <Button onClick={() => setLoadedPage(null)}>Reject page read</Button>
        <output aria-label="Page read requests">{requests}</output>
      </div>
    </main>
  );
}
