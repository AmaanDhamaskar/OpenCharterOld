"use client";

import {
  startTransition,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

export function SavedLibraryUnavailable() {
  return (
    <p role="alert">
      The requested private scenarios are unavailable. Check your access and
      select copies with comparable openings.
    </p>
  );
}

export function SavedLibraryView({
  path,
  search,
  openLibraryAction,
  loading = "Opening private scenarios…",
  fallback = <SavedLibraryUnavailable />,
}: {
  path: string;
  search: string;
  openLibraryAction: () => Promise<ReactNode>;
  loading?: string;
  fallback?: ReactNode;
}) {
  const [result, setResult] = useState<ReactNode>();
  useLayoutEffect(() => {
    let active = true;
    let generation = 0;

    function isCurrentLink() {
      const query = new URLSearchParams(window.location.search);
      query.sort();
      return window.location.pathname === path && query.toString() === search;
    }

    function open() {
      const current = ++generation;
      // Let React finish committing the route before starting the read.
      queueMicrotask(() => {
        if (!active || current !== generation || !isCurrentLink()) return;
        startTransition(async () => {
          let content: ReactNode = null;
          try {
            content = await openLibraryAction();
          } catch {
            // A failed request leaves the library unavailable.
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
  }, [openLibraryAction, path, search]);

  if (result === undefined) return <p role="status">{loading}</p>;
  return result ?? fallback;
}
