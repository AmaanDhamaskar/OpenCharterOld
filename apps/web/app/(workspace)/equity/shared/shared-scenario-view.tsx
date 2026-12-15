"use client";

import {
  startTransition,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { openSharedResult } from "./open-shared-result";

export function SharedScenarioView({
  companyId,
  requestId,
}: {
  companyId: string;
  requestId: string;
}) {
  const [result, setResult] = useState<ReactNode>();
  useLayoutEffect(() => {
    let active = true;
    let generation = 0;

    function isCurrentLink() {
      const { pathname, search } = window.location;
      const query = new URLSearchParams(search);
      return (
        pathname === "/equity/shared" &&
        query.size === 2 &&
        query.get("companyId") === companyId &&
        query.get("requestId") === requestId
      );
    }

    function open() {
      const current = ++generation;
      // Let React finish committing the route before starting the read.
      queueMicrotask(() => {
        if (!active || current !== generation || !isCurrentLink()) return;
        startTransition(async () => {
          let content: ReactNode = null;
          try {
            content = await openSharedResult({ companyId, requestId });
          } catch {
            // A failed request leaves the share unavailable.
          }
          if (active && current === generation && isCurrentLink()) {
            setResult(content);
          }
        });
      });
    }

    function clear() {
      generation++;
      // Clear the document before the browser can retain it in history.
      flushSync(() => setResult(undefined));
    }

    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) open();
    }

    function onPopState() {
      clear();
      open();
    }

    // Next can preserve hidden React trees. Clear their result before paint on reveal.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResult(undefined);
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", onPopState);

    if ("prerendering" in document && document.prerendering) {
      document.addEventListener("prerenderingchange", open, { once: true });
    } else {
      open();
    }

    return () => {
      active = false;
      document.removeEventListener("prerenderingchange", open);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("pagehide", clear);
    };
  }, [companyId, requestId]);

  if (result === undefined)
    return <p role="status">Opening shared scenario…</p>;
  return result ?? <p role="status">This shared scenario is unavailable.</p>;
}
