import "server-only";

import type { readPostingReviewPreview } from "../../../../lib/equity/posting-review-preview";

type Preview = Awaited<ReturnType<typeof readPostingReviewPreview>>["display"];
type Change = { id: string; before: unknown; after: unknown };

function FieldValue({ value }: { value: unknown }) {
  if (value == null) return "None";
  if (Array.isArray(value)) {
    if (!value.length) return "None";
    return (
      <ul className="grid list-disc gap-1 pl-5">
        {value.map((item, index) => (
          <li key={index}>
            <FieldValue value={item} />
          </li>
        ))}
      </ul>
    );
  }
  if (typeof value !== "object")
    return <span className="tabular-nums">{String(value)}</span>;

  return (
    <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[minmax(7rem,1fr)_2fr]">
      {Object.entries(value).map(([key, field]) =>
        field === undefined ? null : (
          <div key={key} className="contents">
            <dt className="text-text-secondary first-letter:uppercase">
              {key
                .replaceAll("_", " ")
                .replaceAll(/([a-z])([A-Z])/gu, "$1 $2")
                .toLowerCase()}
            </dt>
            <dd>
              <FieldValue value={field} />
            </dd>
          </div>
        ),
      )}
    </dl>
  );
}

function Changes({ title, rows }: { title: string; rows: readonly Change[] }) {
  return (
    <div className="grid gap-2">
      <h4 className="font-semibold">{title}</h4>
      {rows.length ? (
        <ul className="grid gap-3">
          {rows.map(({ id, before, after }) => (
            <li
              key={id}
              className="grid gap-2 border-b border-outline-subtle pb-3"
            >
              <p className="font-mono">{id}</p>
              <dl className="grid gap-3 md:grid-cols-2">
                <div className="grid content-start gap-1">
                  <dt className="font-semibold">Before</dt>
                  <dd>
                    <FieldValue value={before} />
                  </dd>
                </div>
                <div className="grid content-start gap-1">
                  <dt className="font-semibold">After</dt>
                  <dd>
                    <FieldValue value={after} />
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-text-secondary">No changes.</p>
      )}
    </div>
  );
}

function EvidenceVersion({
  link,
  absent,
}: {
  link: Preview["evidence"][number]["instrument"];
  absent: string;
}) {
  if (!link) return absent;
  return (
    <>
      Document <span className="font-mono">{link.document_id}</span>
      <br />
      Version <span className="font-mono">{link.document_version_id}</span>
    </>
  );
}

export function ReviewDetails({
  display,
  requestId,
}: {
  display: Preview;
  requestId: string;
}) {
  const { evidence, effects, financings, checks } = display;
  const isNative = display.intent === "post_native";

  return (
    <article
      aria-labelledby="exact-review"
      className="grid min-w-0 gap-5 wrap-anywhere"
    >
      <div className="grid gap-2 rounded-card border border-dashed border-outline px-4 py-3">
        <h3 id="exact-review" className="text-lg font-semibold">
          Exact posting request
        </h3>
        <p className="text-text-secondary">Pending administrator decision</p>
        <FieldValue
          value={{
            requestId,
            operation: isNative ? "Native posting" : "OCF import",
            source: display.source,
            proposerId: display.proposedBy,
            proposedAt: display.proposedAt,
            priorRevision: display.expectedRevision,
            proposedRevision: display.revision,
            comparisonDate: display.asOf,
            priorComparisonDate: display.priorAsOf ?? "Initial ledger",
          }}
        />
      </div>

      <section aria-labelledby="proposed-objects" className="grid gap-2">
        <h3 id="proposed-objects" className="text-base font-semibold">
          Proposed OCF objects
        </h3>
        <p>Affected transaction IDs</p>
        <div className="font-mono">
          <FieldValue value={display.transactionIds} />
        </div>
        <ul className="grid gap-2">
          {display.objects.map((object, index) => (
            <li key={display.addedObjectIds[index]}>
              <details>
                <summary className="w-fit cursor-pointer px-1 py-1 focus-visible:outline-2 focus-visible:outline-accent">
                  {String(object.object_type)}{" "}
                  <span className="font-mono">
                    {display.addedObjectIds[index]}
                  </span>
                </summary>
                <pre className="whitespace-pre-wrap font-mono">
                  {JSON.stringify(object, null, 2)}
                </pre>
              </details>
            </li>
          ))}
        </ul>
        {display.importContext && (
          <details>
            <summary className="w-fit cursor-pointer px-1 py-1 focus-visible:outline-2 focus-visible:outline-accent">
              Exact OCF import context
            </summary>
            <pre className="whitespace-pre-wrap font-mono">
              {JSON.stringify(display.importContext, null, 2)}
            </pre>
          </details>
        )}
      </section>

      <section aria-labelledby="posting-effects" className="grid gap-3">
        <h3 id="posting-effects" className="text-base font-semibold">
          Ledger consequences
        </h3>
        <Changes title="Securities" rows={effects.securities} />
        <Changes title="Stock plans" rows={effects.plans} />
        <Changes
          title="Stock class conversions"
          rows={effects.stockClassConversions}
        />
        <Changes title="Share authorizations" rows={effects.authorizations} />
        {financings.financings.length > 0 && (
          <details>
            <summary className="w-fit cursor-pointer px-1 py-1 focus-visible:outline-2 focus-visible:outline-accent">
              Completed financings in the proposed ledger
            </summary>
            <FieldValue value={financings} />
          </details>
        )}
      </section>

      <section aria-labelledby="review-evidence" className="grid gap-2">
        <h3 id="review-evidence" className="text-base font-semibold">
          Transaction evidence
        </h3>
        <p>
          Corporate consent and administrator posting approval are separate
          records.
        </p>
        {evidence.length ? (
          <ul className="grid gap-3">
            {evidence.map((row) => (
              <li
                key={row.transaction_id}
                className="grid gap-1 border-b border-outline-subtle pb-2"
              >
                <p>
                  <span className="font-mono">{row.transaction_id}</span> ·{" "}
                  {row.transaction_row_id ? "Posted" : "Proposed"}
                </p>
                <dl className="grid gap-1 md:grid-cols-2">
                  <div>
                    <dt className="font-semibold">Instrument</dt>
                    <dd>
                      <EvidenceVersion
                        link={row.instrument}
                        absent="Missing instrument evidence"
                      />
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold">Corporate consent</dt>
                    <dd>
                      <EvidenceVersion
                        link={row.consent}
                        absent="Missing corporate consent"
                      />
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-text-secondary">
            No transaction evidence applies.
          </p>
        )}
      </section>

      <section aria-labelledby="posting-checks" className="grid gap-2">
        <h3 id="posting-checks" className="text-base font-semibold">
          Ledger checks and exceptions
        </h3>
        <FieldValue value={checks} />
      </section>
    </article>
  );
}
