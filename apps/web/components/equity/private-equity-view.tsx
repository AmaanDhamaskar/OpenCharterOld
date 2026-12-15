"use client";

import { usePathname } from "next/navigation";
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
  openAction: () => Promise<ReactNode>;
  pending: string;
  unavailable: string;
}) {
  const activePathname = usePathname();
  const [result, setResult] = useState<ReactNode>();

  useLayoutEffect(() => {
    if (activePathname !== pathname) return;
    let active = true;
    let generation = 0;

    function open() {
      const current = ++generation;
      const { search } = window.location;
      const canDisplay = () =>
        active &&
        current === generation &&
        window.location.pathname === pathname &&
        window.location.search === search;

      // Wait for the route commit before requesting private content.
      queueMicrotask(() => {
        if (!canDisplay()) return;
        startTransition(async () => {
          let content: ReactNode = null;
          try {
            content = await openAction();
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
      clear();
      open();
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
  }, [activePathname, pathname, openAction]);

  if (activePathname !== pathname) return null;
  if (result === undefined) return <p role="status">{pending}</p>;
  return result ?? <p role="status">{unavailable}</p>;
}
