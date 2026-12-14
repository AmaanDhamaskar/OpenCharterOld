"use client";

import { useEffect, useRef, type ReactNode } from "react";

export function AccessListHeading({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // Next scrolls to the fragment but leaves keyboard focus on the old page.
    if (window.location.hash === `#${id}`) heading.current?.focus();
  }, [id]);

  return (
    <h2 id={id} tabIndex={-1} ref={heading}>
      {children}
    </h2>
  );
}
