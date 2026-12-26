"use client";

import { Button } from "@opencharter/ui";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FindingCard } from "./card.tsx";
import {
  dismissalReasons,
  type FindingPage,
  type FindingWorkspace,
} from "./model.ts";

type DismissalResult =
  | { status: "dismissed"; reason: keyof typeof dismissalReasons }
  | { status: "unavailable" };

type Props = {
  workspace: FindingWorkspace;
  loadAction: (after?: unknown) => Promise<FindingPage>;
  dismissAction?: (input: unknown) => Promise<DismissalResult>;
};

const unavailable = { status: "unavailable" } as const;

export function FindingInbox(props: Props) {
  const pathname = usePathname();
  const [visit, setVisit] = useState(0);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    function hide() {
      flushSync(() => setHidden(true));
    }

    function restore(event: PageTransitionEvent) {
      if (event.persisted) setHidden(false);
    }

    function revisit() {
      flushSync(() => setVisit((entry) => entry + 1));
    }

    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    window.addEventListener("popstate", revisit);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("popstate", revisit);
    };
  }, []);

  if (hidden || pathname !== `/${props.workspace}/findings`) return null;
  return <FindingQueue key={visit} {...props} />;
}

function FindingQueue({ loadAction, dismissAction }: Props) {
  const [page, setPage] = useState<FindingPage>();
  const [message, setMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    let current = true;
    void loadAction()
      .catch(() => unavailable)
      .then((result) => {
        if (current) setPage(result);
      });
    return () => {
      current = false;
    };
  }, [loadAction]);

  type Cursor = NonNullable<Extract<FindingPage, { status: "ok" }>["next"]>;

  async function load(after?: Cursor) {
    if (busy.current) return;
    busy.current = true;
    heading.current?.focus();
    setPage(undefined);
    setMessage("");
    setPage(await loadAction(after).catch(() => unavailable));
    busy.current = false;
  }

  async function dismiss(input: unknown) {
    if (!dismissAction || busy.current) return;
    busy.current = true;
    setPage(undefined);
    setMessage("");
    requestAnimationFrame(() => heading.current?.focus());
    const result = await dismissAction(input).catch(() => unavailable);
    setPage(await loadAction().catch(() => unavailable));
    setMessage(
      result.status === "dismissed"
        ? `Finding dismissed. Reason saved as “${dismissalReasons[result.reason]}”.`
        : "Could not confirm dismissal. Current findings have been checked again.",
    );
    busy.current = false;
  }

  const next = page?.status === "ok" ? page.next : null;
  return (
    <section aria-labelledby="current-findings" className="grid min-w-0 gap-4">
      <h2
        id="current-findings"
        ref={heading}
        tabIndex={-1}
        className="text-xl font-semibold"
      >
        Current findings
      </h2>
      <p role="status" className={message || !page ? "" : "sr-only"}>
        {page ? message : "Checking findings…"}
      </p>
      {page?.status === "unavailable" && (
        <p role="alert">Findings are unavailable. Check your access.</p>
      )}
      {page?.status === "ok" &&
        (page.findings.length ? (
          <ul className="divide-y divide-outline-subtle border-y border-outline-subtle">
            {page.findings.map((row) => (
              <li key={`${row.finding_id}/${row.version}`}>
                <FindingCard
                  row={row}
                  onDismiss={dismissAction ? dismiss : undefined}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p>No current findings on this page.</p>
        ))}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!page} onClick={() => void load()}>
          Refresh findings
        </Button>
        {next && (
          <Button onClick={() => void load(next)}>Next findings page</Button>
        )}
      </div>
    </section>
  );
}
