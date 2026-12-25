"use client";

import { usePathname, useSearchParams } from "next/navigation";
import {
  startTransition,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

function matchesLocation(pathname: string, search: string) {
  return (
    window.location.pathname === pathname &&
    new URLSearchParams(window.location.search).toString() === search
  );
}

export function PrivateEquityView({
  pathname,
  openAction,
  pending,
  unavailable,
}: {
  pathname: "/equity" | "/holdings" | `/equity/findings/${string}`;
  openAction: (search: string) => Promise<ReactNode>;
  pending: string;
  unavailable: string;
}) {
  const activePathname = usePathname();
  const activeSearch = useSearchParams().toString();
  const [result, setResult] = useState<ReactNode>();

  useLayoutEffect(() => {
    if (activePathname !== pathname) return;
    let active = true;
    let generation = 0;

    function open() {
      const current = ++generation;
      const canDisplay = () =>
        active &&
        current === generation &&
        matchesLocation(pathname, activeSearch);

      // Wait until all layout effects for this route commit have run.
      queueMicrotask(() => {
        if (!canDisplay()) return;
        startTransition(async () => {
          let content: ReactNode = null;
          try {
            content = await openAction(activeSearch);
          } catch {
            // Transport and server failures leave the private view unavailable.
          }
          if (canDisplay()) setResult(content);
        });
      });
    }

    function clear() {
      generation++;
      // Remove private content before the browser restores or retains the page.
      flushSync(() => setResult(undefined));
    }

    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) open();
    }

    function onPopState() {
      // Separate visits can have identical URLs.
      clear();
      if (matchesLocation(pathname, activeSearch)) open();
    }

    // Next may restore a hidden React tree. Clear its result before paint.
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
  }, [activePathname, activeSearch, pathname, openAction]);

  useLayoutEffect(() => {
    if (
      pathname !== "/equity" ||
      activePathname !== pathname ||
      !result ||
      !matchesLocation(pathname, activeSearch)
    ) {
      return;
    }

    // Native fragment restoration can run before the authorized result mounts.
    const { hash } = window.location;
    if (!hash.startsWith("#transaction-evidence-")) return;
    const target = document.getElementById(hash.slice(1));
    target?.focus({ preventScroll: true });
    target?.scrollIntoView();
  }, [activePathname, activeSearch, pathname, result]);

  if (activePathname !== pathname) return null;
  if (result === undefined) return <p role="status">{pending}</p>;
  return result ?? <p role="status">{unavailable}</p>;
}
