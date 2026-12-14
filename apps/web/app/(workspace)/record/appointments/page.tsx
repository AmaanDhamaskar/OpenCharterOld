import { Badge, EmptyState, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { RoleHeld } from "@opencharter/core";
import {
  listAppointments,
  RecordOperationError,
} from "../../../../lib/record/operations";
import { getWorkspaceMembership } from "../../../../lib/workspace/membership";
import { getWorkspace } from "../../../../lib/workspace/routes";
import { renderAppointmentEditor } from "./editor";
import {
  appointmentKinds,
  appointmentsPath,
  appointmentsQuery,
  personPath,
} from "./inputs";
import { appointmentPerson } from "./server";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function TermDate({ value }: { value: string }) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

function termStatus({ starts_on, ends_on }: RoleHeld, asOf: string) {
  if (starts_on > asOf) return "Scheduled";
  if (ends_on && ends_on < asOf) return "Prior";
  return "Current";
}

function handleReadError(error: unknown) {
  if (!(error instanceof RecordOperationError)) throw error;
  if (error.code === "unauthenticated") redirect("/sign-in");
  if (error.code === "forbidden") notFound();
  return undefined;
}

function AppointmentsUnavailable() {
  return (
    <>
      <PageHeader title="Leadership history" />
      <EmptyState
        title="Appointments unavailable"
        description="Reload this page to try again."
      />
    </>
  );
}

export default async function AppointmentsPage({
  searchParams,
}: PageProps<"/record/appointments">) {
  const workspace = await getWorkspaceMembership();
  if (!workspace || !getWorkspace(workspace.view, "record")) notFound();
  const companyId = workspace.membership.company_id;
  const query = appointmentsQuery.safeParse(await searchParams);
  if (!query.success) notFound();

  const { after } = query.data;
  if ("mode" in query.data) {
    const editor = await renderAppointmentEditor(
      companyId,
      query.data,
      appointmentsPath(after),
      appointmentsPath(after, query.data),
    ).catch(handleReadError);
    return editor ?? <AppointmentsUnavailable />;
  }
  const list = await listAppointments({
    companyId,
    period: "all",
    cursor: after,
  }).catch(handleReadError);
  if (!list) return <AppointmentsUnavailable />;

  const { items, nextCursor } = list;
  const personIds = [...new Set(items.map((row) => row.person_id))];
  const names = await Promise.all(
    personIds.map(
      async (id) => [id, await appointmentPerson(companyId, id)] as const,
    ),
  ).catch(handleReadError);
  if (!names) return <AppointmentsUnavailable />;

  const people = new Map(names);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Leadership history"
        action={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/record/directory"
              className="oc-button"
              data-variant="quiet"
            >
              Directory
            </Link>
            <Link
              href={appointmentsPath(after, { mode: "add" })}
              className="oc-button"
              data-variant="primary"
            >
              Add appointment
            </Link>
          </div>
        }
      />
      {items.length === 0 ? (
        <EmptyState
          title={after ? "No more appointments" : "No appointments yet"}
          description={
            after
              ? "Return to the first page to browse again."
              : "Add an officer or director appointment using a person from the directory."
          }
        />
      ) : (
        <ul
          role="list"
          aria-label="Appointments"
          className="divide-y divide-outline-subtle rounded-card border border-outline-subtle"
        >
          {items.map((row) => {
            const person = people.get(row.person_id);
            return (
              <li
                key={row.id}
                className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:p-4"
              >
                <div className="min-w-0">
                  <h2 className="font-semibold wrap-anywhere">
                    <bdi>{row.title}</bdi>
                  </h2>
                  <p className="wrap-anywhere text-text-secondary">
                    {appointmentKinds[row.kind]} ·{" "}
                    {person ? (
                      <Link
                        href={personPath(person.id)}
                        prefetch={false}
                        className="text-accent underline underline-offset-2"
                      >
                        <bdi>{person.label}</bdi>
                      </Link>
                    ) : (
                      "Person unavailable"
                    )}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-text-secondary">
                    <span>
                      Start <TermDate value={row.starts_on} />
                    </span>
                    <span>
                      {row.ends_on ? (
                        <>
                          End <TermDate value={row.ends_on} />
                        </>
                      ) : (
                        "Open-ended"
                      )}
                    </span>
                    <Badge>{termStatus(row, today)}</Badge>
                  </p>
                </div>
                <div className="flex flex-wrap items-start gap-1">
                  <Link
                    href={appointmentsPath(after, {
                      mode: "edit",
                      id: row.id,
                    })}
                    prefetch={false}
                    className="oc-button"
                    data-variant="quiet"
                    aria-label={`Edit ${row.title}`}
                  >
                    Edit
                  </Link>
                  {!row.ends_on && (
                    <Link
                      href={appointmentsPath(after, {
                        mode: "end",
                        id: row.id,
                      })}
                      prefetch={false}
                      className="oc-button"
                      data-variant="quiet"
                      aria-label={`End term for ${row.title}`}
                    >
                      End term
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {(after || nextCursor) && (
        <nav aria-label="Appointment pages" className="flex flex-wrap gap-2">
          {after && (
            <Link href={appointmentsPath()} className="oc-button">
              First page
            </Link>
          )}
          {nextCursor && (
            <Link href={appointmentsPath(nextCursor)} className="oc-button">
              Next page
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
