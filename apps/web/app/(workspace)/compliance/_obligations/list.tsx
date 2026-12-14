"use client";

import { Badge, Button, EmptyState } from "@opencharter/ui";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import {
  cadences,
  displayDate,
  obligationPath,
  statusLabel,
  type ObligationCursor,
  type ObligationPage,
} from "./model";

export function ObligationList({
  initial,
  loadPage,
}: {
  initial: ObligationPage;
  loadPage: (cursor?: ObligationCursor) => Promise<ObligationPage | null>;
}) {
  const section = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<{
    page: ObligationPage;
    after: boolean;
  }>();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(false);
  const page = loaded?.page ?? initial;

  function browse(cursor?: ObligationCursor) {
    startTransition(async () => {
      setError(false);
      const result = await loadPage(cursor).catch(() => null);
      if (result) {
        setLoaded({ page: result, after: cursor !== undefined });
        section.current?.focus();
      } else {
        setError(true);
      }
    });
  }

  return (
    <div
      ref={section}
      tabIndex={-1}
      role="group"
      aria-label="Obligation results"
      className="grid min-w-0 gap-3"
    >
      {page.items.length ? (
        <ul
          role="list"
          aria-label="Obligations"
          className="divide-y divide-outline-subtle rounded-card border border-outline-subtle"
        >
          {page.items.map((item) => (
            <li key={item.id} className="grid min-w-0 gap-1 px-4 py-3">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                <Link
                  href={obligationPath(item.id)}
                  prefetch={false}
                  className="min-w-0 font-semibold wrap-anywhere text-accent underline underline-offset-2"
                >
                  <bdi>{item.title}</bdi>
                </Link>
                <Badge>{statusLabel[item.status]}</Badge>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 wrap-anywhere text-text-secondary">
                <span>
                  Due{" "}
                  <time dateTime={item.due_on}>{displayDate(item.due_on)}</time>
                </span>
                <span>
                  {item.cadence
                    ? `${cadences[item.cadence]} recurrence`
                    : "Deadline"}
                </span>
                <span>
                  Owner <bdi>{item.owner}</bdi>
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title={
            loaded?.after ? "No more obligations" : "No matching obligations"
          }
          description={
            loaded?.after
              ? "Return to the first page to browse again."
              : "Add an obligation or choose a different status."
          }
        />
      )}
      {(loaded?.after || page.nextCursor) && (
        <nav aria-label="Obligation pages" className="flex flex-wrap gap-2">
          {loaded?.after && (
            <Button
              aria-disabled={pending}
              onClick={() => {
                if (!pending) browse();
              }}
            >
              First page
            </Button>
          )}
          {page.nextCursor && (
            <Button
              aria-disabled={pending}
              onClick={() => {
                if (!pending && page.nextCursor) browse(page.nextCursor);
              }}
            >
              Next page
            </Button>
          )}
        </nav>
      )}
      <p role="status" className="text-text-secondary">
        {pending
          ? "Loading obligations…"
          : error
            ? "Could not load obligations. Try again."
            : ""}
      </p>
    </div>
  );
}
