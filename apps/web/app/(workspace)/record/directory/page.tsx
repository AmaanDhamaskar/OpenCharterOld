import { EmptyState, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  directoryQuerySchema,
  readDirectory,
  type DirectoryKind,
} from "../../../../lib/record/directory";
import { saveEntry } from "./actions";
import { NameForm } from "./name-form";

function directoryHref(kind: DirectoryKind, after?: string, edit?: string) {
  const params = new URLSearchParams({ kind });
  if (after) params.set("after", after);
  if (edit) params.set("edit", edit);
  return `/record/directory?${params}`;
}

export default async function DirectoryPage({
  searchParams,
}: PageProps<"/record/directory">) {
  const query = directoryQuerySchema.safeParse(await searchParams);
  if (!query.success) notFound();
  const directory = await readDirectory(query.data);
  if (directory.status === "forbidden") notFound();

  const { kind, after, edit } = query.data;
  const listHref = directoryHref(kind, after);
  const collection = kind === "person" ? "People" : "Organizations";

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Directory"
        action={
          <Link href="/record" className="oc-button" data-variant="quiet">
            Company record
          </Link>
        }
      />
      <nav aria-label="Directory sections" className="flex flex-wrap gap-2">
        <Link
          href={directoryHref("person")}
          aria-current={kind === "person" ? "page" : undefined}
          className="oc-button"
          data-variant="quiet"
        >
          People
        </Link>
        <Link
          href={directoryHref("organization")}
          aria-current={kind === "organization" ? "page" : undefined}
          className="oc-button"
          data-variant="quiet"
        >
          Organizations
        </Link>
        <Link
          href="/record/appointments"
          className="oc-button"
          data-variant="quiet"
        >
          Leadership history
        </Link>
      </nav>
      {directory.status === "unavailable" ? (
        <EmptyState
          title="Directory unavailable"
          description="Reload the directory to try again."
        />
      ) : (
        <>
          {edit && !directory.entry ? (
            <EmptyState
              title="Entry unavailable"
              description="This entry could not be opened in the current company."
              action={
                <Link href={listHref} className="oc-button">
                  Back to list
                </Link>
              }
            />
          ) : (
            <NameForm
              key={`${directory.companyId}:${kind}:${edit ?? "new"}`}
              kind={kind}
              currentName={directory.entry?.name}
              listHref={listHref}
              editHref={edit ? directoryHref(kind, after, edit) : undefined}
              saveAction={saveEntry.bind(
                null,
                directory.companyId,
                kind,
                directory.entry
                  ? {
                      id: directory.entry.id,
                      updatedAt: directory.entry.updated_at,
                    }
                  : null,
              )}
            />
          )}
          <section aria-labelledby="directory-list" className="grid gap-3">
            <h2 id="directory-list" className="text-base font-semibold">
              {collection}
            </h2>
            {directory.rows.length === 0 ? (
              <p className="text-text-secondary">
                {after
                  ? "No more entries."
                  : kind === "person"
                    ? "No people yet."
                    : "No organizations yet."}
              </p>
            ) : (
              <ul className="divide-y divide-outline-subtle border-y border-outline-subtle">
                {directory.rows.map((row) => (
                  <li
                    key={row.id}
                    className="flex items-center justify-between gap-3 py-1"
                  >
                    <span className="min-w-0 wrap-anywhere">{row.name}</span>
                    <Link
                      href={directoryHref(kind, after, row.id)}
                      aria-label={`Rename ${row.name}`}
                      className="oc-button"
                      data-variant="quiet"
                    >
                      Rename
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {(after || directory.next) && (
              <nav
                aria-label={`${collection} pages`}
                className="flex flex-wrap gap-2"
              >
                {after && (
                  <Link href={directoryHref(kind)} className="oc-button">
                    First page
                  </Link>
                )}
                {directory.next && (
                  <Link
                    href={directoryHref(kind, directory.next)}
                    className="oc-button"
                  >
                    Next page
                  </Link>
                )}
              </nav>
            )}
          </section>
        </>
      )}
    </div>
  );
}
