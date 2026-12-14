"use client";

import Link from "next/link";
import {
  useActionState,
  useEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import type { describeHistoryEvent } from "../../../../lib/history/presentation";
import { Fields, RecordIdentity, Value, type DisplayValue } from "./details";

export type SelectedEvent = {
  event: Pick<
    ReturnType<typeof describeHistoryEvent>,
    "title" | "recordId" | "occurredAt" | "actorId" | "accessLabel"
  >;
  sourceVersionId: string | null;
  changes: { label: string; before: DisplayValue; after: DisplayValue }[];
  sourceLinks: { href: string; label: string }[];
  sourceAvailable: boolean;
};

type Selection = SelectedEvent | "unavailable" | null;

export function EventSelection({
  select,
  children,
}: {
  select: (previous: Selection, form: FormData) => Promise<Selection>;
  children: ReactNode;
}) {
  const [selection, submit, pending] = useActionState(select, null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!pending && selection) heading.current?.focus();
  }, [pending, selection]);

  return (
    <>
      {pending && <p role="status">Loading change details…</p>}
      {!pending && selection === "unavailable" && (
        <h3 ref={heading} tabIndex={-1} className="font-semibold">
          Change details unavailable
        </h3>
      )}
      {!pending && selection && selection !== "unavailable" && (
        <SelectedDetails selection={selection} heading={heading} />
      )}
      <form action={submit}>
        <fieldset disabled={pending} className="min-w-0">
          {children}
        </fieldset>
      </form>
    </>
  );
}

function SelectedDetails({
  selection: { event, changes, sourceVersionId, sourceLinks, sourceAvailable },
  heading,
}: {
  selection: SelectedEvent;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <section
      aria-labelledby="selected-change"
      className="grid min-w-0 gap-3 rounded-card border border-outline-subtle p-4"
    >
      <h3
        id="selected-change"
        aria-describedby="selected-record"
        ref={heading}
        tabIndex={-1}
        className="font-semibold"
      >
        {event.title}
      </h3>
      <p id="selected-record">
        <RecordIdentity recordId={event.recordId} />
      </p>
      <p className="wrap-anywhere text-text-secondary">
        By {event.actorId ?? "System"} · <Value value={event.occurredAt} /> ·{" "}
        {event.accessLabel}
      </p>
      {changes.length ? (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <section className="grid content-start gap-2">
            <h4 className="font-semibold">Before</h4>
            <Fields
              fields={changes.map(({ label, before }) => ({
                label,
                value: before,
              }))}
            />
          </section>
          <section className="grid content-start gap-2">
            <h4 className="font-semibold">After</h4>
            <Fields
              fields={changes.map(({ label, after }) => ({
                label,
                value: after,
              }))}
            />
          </section>
        </div>
      ) : (
        <p className="text-text-secondary">No display fields changed.</p>
      )}
      <section className="grid gap-2">
        <h4 className="font-semibold">Sources</h4>
        {sourceVersionId ? (
          <p className="wrap-anywhere text-text-secondary">
            Recorded version {sourceVersionId}
            {!sourceAvailable && " · Source unavailable"}
          </p>
        ) : (
          <p className="text-text-secondary">
            No source recorded for this change.
          </p>
        )}
        {sourceLinks.length > 0 && (
          <ul className="grid gap-1">
            {sourceLinks.map(({ href, label }) => (
              <li key={href} className="wrap-anywhere">
                <Link
                  href={href}
                  prefetch={false}
                  className="text-accent underline underline-offset-2"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
