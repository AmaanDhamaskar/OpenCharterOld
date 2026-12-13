import { EmptyState, PageHeader } from "@opencharter/ui";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { getAppointment } from "../../../../lib/record/operations";
import { AppointmentForm } from "./appointment-form";
import { appointmentsPath, type AppointmentValue, type Editor } from "./inputs";
import {
  appointmentPerson,
  readDocumentChoices,
  readPeopleChoices,
  readVersionChoices,
  submitAppointment,
} from "./server";

const titles = {
  add: "Add appointment",
  edit: "Edit appointment",
  end: "End appointment",
};

export async function renderAppointmentEditor(
  companyId: string,
  editor: Editor,
  listHref: string,
  reloadHref: string,
) {
  const row =
    "id" in editor
      ? await getAppointment({ companyId, appointmentId: editor.id })
      : null;
  const [person, people] = await Promise.all([
    row && appointmentPerson(companyId, row.person_id),
    editor.mode === "end" ? null : readPeopleChoices(companyId),
  ]);
  if (editor.mode !== "add" && (!row || !person)) {
    return (
      <>
        <PageHeader title="Leadership history" />
        <EmptyState
          title="Appointment unavailable"
          description="This appointment could not be opened in the current company."
          action={
            <Link href={listHref} className="oc-button">
              Back to appointments
            </Link>
          }
        />
      </>
    );
  }

  const appointment: AppointmentValue | null = row && {
    person_id: row.person_id,
    title: row.title,
    kind: row.kind,
    starts_on: row.starts_on,
    ends_on: row.ends_on,
  };
  const ending = editor.mode === "end" ? appointment : null;
  const target = row && { id: row.id, updated_at: row.updated_at };

  async function save(form: FormData) {
    "use server";
    const result = await submitAppointment(
      companyId,
      target,
      form,
      ending ?? undefined,
    );
    if (result === "saved") revalidatePath(appointmentsPath());
    return result;
  }

  async function loadPeople(cursor?: string) {
    "use server";
    return readPeopleChoices(companyId, cursor);
  }

  async function loadDocuments(cursor?: string) {
    "use server";
    return readDocumentChoices(companyId, cursor).catch(() => null);
  }

  async function loadVersions(documentId: string, cursor?: string) {
    "use server";
    return readVersionChoices(companyId, documentId, cursor).catch(() => null);
  }

  return (
    <div className="grid gap-5">
      <PageHeader title={titles[editor.mode]} />
      <AppointmentForm
        key={`${companyId}:${editor.mode}:${row?.id ?? "new"}`}
        mode={editor.mode}
        appointment={appointment}
        person={person}
        people={people}
        listHref={listHref}
        reloadHref={reloadHref}
        saveAction={save}
        loadPeople={loadPeople}
        loadDocuments={loadDocuments}
        loadVersions={loadVersions}
      />
    </div>
  );
}
