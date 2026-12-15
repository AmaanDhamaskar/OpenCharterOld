"use client";

import { usePathname, useSearchParams } from "next/navigation";
import {
  startTransition,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

export function PrivateEquityView({
  pathname,
  openAction,
  pending,
  unavailable,
}: {
  pathname: "/equity" | "/holdings";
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
    let leftCommittedView = false;

    function isCommittedLocation() {
      return (
        window.location.pathname === pathname &&
        new URLSearchParams(window.location.search).toString() === activeSearch
      );
    }

    function open() {
      const current = ++generation;
      const canDisplay = () =>
        active && current === generation && isCommittedLocation();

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
      // Scrub the outgoing document before the browser can retain it.
      flushSync(() => setResult(undefined));
    }

    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) open();
    }

    function onPopState() {
      if (!isCommittedLocation()) {
        leftCommittedView = true;
        clear();
      } else if (leftCommittedView) {
        // History can return before Next commits the intervening route.
        leftCommittedView = false;
        open();
      }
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

  if (activePathname !== pathname) return null;
  if (result === undefined) return <p role="status">{pending}</p>;
  return result ?? <p role="status">{unavailable}</p>;
}
