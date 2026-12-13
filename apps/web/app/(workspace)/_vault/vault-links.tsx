import Link from "next/link";
import type { ReactNode } from "react";

export function VaultBackLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      className="oc-button"
      data-variant="quiet"
    >
      {children}
    </Link>
  );
}

export function VaultPagination({
  first,
  next,
}: {
  first?: string;
  next?: string;
}) {
  if (!first && !next) return null;
  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap gap-2">
      {first && (
        <Link href={first} prefetch={false} className="oc-button">
          First page
        </Link>
      )}
      {next && (
        <Link href={next} prefetch={false} className="oc-button">
          Next page
        </Link>
      )}
    </nav>
  );
}
