"use client";

import { Button } from "@opencharter/ui";
import { useActionState, useEffect, useRef, type ReactNode } from "react";

export type ReviewSelection = { view: ReactNode } | { error: string };

type QueueData = {
  revision: string;
  rows: {
    requestId: string;
    submissionId: string;
    label: string;
    proposedAt: string;
    objectCount: number;
  }[];
  selectAction: (data: FormData) => Promise<ReviewSelection>;
  nextAction?: () => Promise<QueuePage>;
};
export type QueuePage = QueueData | { error: string };

function ReviewRequests({ queue }: { queue: QueueData }) {
  const [review, select, pending] = useActionState(
    async (_previous: ReviewSelection | null, data: FormData) => {
      try {
        return await queue.selectAction(data);
      } catch {
        return { error: "Equity review is unavailable." };
      }
    },
    null,
  );
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (review) result.current?.focus();
  }, [review]);

  return (
    <>
      <form action={select} aria-label="Select a pending posting request">
        <ul className="divide-y divide-outline-subtle border-y border-outline-subtle">
          {queue.rows.map(
            ({ requestId, submissionId, label, proposedAt, objectCount }) => (
              <li
                key={requestId}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <p className="font-semibold">{label}</p>
                  <p className="text-text-secondary">
                    {objectCount} {objectCount === 1 ? "object" : "objects"} ·{" "}
                    <time dateTime={proposedAt}>{proposedAt}</time>
                  </p>
                  <p>
                    Request{" "}
                    <span className="break-all font-mono">{requestId}</span>
                  </p>
                  <p>
                    Submission{" "}
                    <span className="break-all font-mono">{submissionId}</span>
                  </p>
                </div>
                <Button
                  type="submit"
                  name="request"
                  value={requestId}
                  disabled={pending}
                >
                  Review request<span className="sr-only"> {requestId}</span>
                </Button>
              </li>
            ),
          )}
        </ul>
      </form>
      {pending && <p role="status">Checking the exact posting request…</p>}
      {review && (
        <div
          ref={result}
          role="region"
          aria-label="Posting review result"
          tabIndex={-1}
          className="grid min-w-0 gap-5 focus-visible:outline-2 focus-visible:outline-accent"
        >
          {"error" in review ? <p role="alert">{review.error}</p> : review.view}
        </div>
      )}
    </>
  );
}

export function ReviewQueue({ initial }: { initial: QueuePage }) {
  const [queue, next, pending] = useActionState<QueuePage, FormData>(
    async (current) => {
      try {
        if ("nextAction" in current && current.nextAction)
          return await current.nextAction();
      } catch {
        return { error: "Equity review is unavailable." };
      }
      return current;
    },
    initial,
  );
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (queue !== initial) heading.current?.focus();
  }, [queue, initial]);

  return (
    <section aria-labelledby="pending-requests" className="grid min-w-0 gap-4">
      <h2
        id="pending-requests"
        ref={heading}
        tabIndex={-1}
        className="text-xl font-semibold"
      >
        Pending posting requests
      </h2>
      {"error" in queue ? (
        <p role="alert">{queue.error}</p>
      ) : (
        <>
          <p>
            Ledger revision{" "}
            <span className="tabular-nums">{queue.revision}</span>
          </p>
          {queue.rows.length > 0 ? (
            <ReviewRequests key={queue.rows[0]?.requestId} queue={queue} />
          ) : (
            <p>No pending posting requests at this revision.</p>
          )}
          {queue.nextAction && (
            <form action={next}>
              <Button type="submit" disabled={pending}>
                Older requests
              </Button>
            </form>
          )}
          {pending && <p role="status">Checking older requests…</p>}
        </>
      )}
      <form action="/equity/review">
        <Button type="submit" variant="quiet">
          Reload review queue
        </Button>
      </form>
    </section>
  );
}
