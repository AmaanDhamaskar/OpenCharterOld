import { EmptyState } from "@opencharter/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  newObligationPath,
  obligationListPath,
  statusQuery,
  type ObligationCursor,
  type StatusFilter,
} from "./model";
import { ObligationList } from "./list";
import { handleReadError, readObligationPage } from "./reads";

const filters: { status: StatusFilter; label: string }[] = [
  { status: undefined, label: "All" },
  { status: "open", label: "Open" },
  { status: "completed", label: "Completed" },
];

export async function ObligationTracker({
  companyId,
  searchParams,
}: {
  companyId: string;
  searchParams: PageProps<"/[workspace]">["searchParams"];
}) {
  const query = statusQuery.safeParse(await searchParams);
  if (!query.success) notFound();
  const { status } = query.data;
  const initial = await readObligationPage(companyId, status).catch(
    handleReadError,
  );

  async function loadPage(cursor?: ObligationCursor) {
    "use server";
    return readObligationPage(companyId, status, cursor).catch(() => null);
  }

  return (
    <section
      aria-labelledby="obligations-heading"
      className="grid min-w-0 gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="obligations-heading" className="text-base font-semibold">
          Obligations
        </h2>
        {initial && (
          <Link
            href={newObligationPath}
            prefetch={false}
            className="oc-button"
            data-variant="primary"
          >
            Add obligation
          </Link>
        )}
      </div>
      <nav aria-label="Obligation status" className="flex flex-wrap gap-2">
        {filters.map((filter) => (
          <Link
            key={filter.label}
            href={obligationListPath(filter.status)}
            prefetch={false}
            className="oc-button"
            data-variant={filter.status === status ? "secondary" : "quiet"}
            aria-current={filter.status === status ? "page" : undefined}
          >
            {filter.label}
          </Link>
        ))}
      </nav>
      {initial ? (
        <ObligationList
          key={status ?? "all"}
          initial={initial}
          loadPage={loadPage}
        />
      ) : (
        <EmptyState
          title="Obligations unavailable"
          description="Reload this page to try again."
        />
      )}
    </section>
  );
}
