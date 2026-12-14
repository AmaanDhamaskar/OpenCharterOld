"use client";

import { Button, DatePicker, Input } from "@opencharter/ui";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { EvidencePicker, PagedSelect, type LoadChoices } from "./choices";
import {
  appointmentKinds,
  personPath,
  type AppointmentValue,
  type Choice,
  type Choices,
  type EditorMode,
  type EvidenceChoice,
  type SaveResult,
} from "./inputs";

const submitLabels = {
  add: "Add appointment",
  edit: "Save appointment",
  end: "End appointment",
};
const success = {
  add: "Appointment added.",
  edit: "Appointment saved.",
  end: "Appointment end date saved.",
};
const notices = {
  invalid: "Choose a person and role, enter a valid title and check the dates.",
  stale:
    "This appointment changed while you were editing. Reload it before saving.",
  denied: "You no longer have access to save this appointment.",
  person: "Choose an available person from the directory.",
  evidence: "Choose an available Record document version.",
  unavailable: "Could not save this appointment. Try again.",
};

type Save = (form: FormData) => Promise<SaveResult>;
type Values = {
  person: Choice | null;
  kind: string;
  title: string;
  startsOn: string;
  endsOn: string;
  evidence: EvidenceChoice | null;
};

export function AppointmentForm({
  mode,
  appointment,
  person,
  people,
  listHref,
  reloadHref,
  saveAction,
  loadPeople,
  loadDocuments,
  loadVersions,
}: {
  mode: EditorMode;
  appointment: AppointmentValue | null;
  person: Choice | null;
  people: Choices<Choice> | null;
  listHref: string;
  reloadHref: string;
  saveAction: Save;
  loadPeople: LoadChoices<Choice>;
  loadDocuments: LoadChoices<Choice>;
  loadVersions: (
    documentId: string,
    cursor?: string,
  ) => Promise<Choices<EvidenceChoice> | null>;
}) {
  const focus = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{ values: Values; save: Save } | null>(
    null,
  );
  const values = draft?.values ?? {
    person,
    kind: appointment?.kind ?? "",
    title: appointment?.title ?? "",
    startsOn: appointment?.starts_on ?? "",
    endsOn: appointment?.ends_on ?? "",
    evidence: null,
  };
  const save = draft?.save ?? saveAction;
  function change(fields: Partial<Values>) {
    // Keep the displayed revision paired with the user's draft across RSC refreshes.
    setDraft({ values: { ...values, ...fields }, save });
  }

  const [state, submit, pending] = useActionState<
    SaveResult | "idle",
    FormData
  >(async (_, form) => {
    const result = await save(form).catch((): SaveResult => "unavailable");
    if (result === "saved") setDraft(null);
    return result;
  }, "idle");
  useEffect(() => {
    if (mode !== "add") focus.current?.focus();
  }, [mode]);
  const ending = mode === "end";
  const locked = pending || state === "stale" || state === "denied";
  const status = pending
    ? "Saving…"
    : state === "saved"
      ? success[mode]
      : state === "invalid" && ending
        ? "Enter an end date on or after the start date."
        : state === "idle"
          ? ""
          : notices[state];

  return (
    <form
      action={submit}
      aria-label={submitLabels[mode]}
      className="grid max-w-xl gap-3"
    >
      <fieldset disabled={locked} className="grid min-w-0 gap-3">
        {ending ? (
          <p className="wrap-anywhere text-text-secondary">
            {values.title} for{" "}
            {values.person && (
              <Link
                href={personPath(values.person.id)}
                className="text-accent underline underline-offset-2"
              >
                {values.person.label}
              </Link>
            )}
            . The end date is the last day of this appointment.
          </p>
        ) : (
          <>
            <label className="grid gap-1">
              Title
              <Input
                ref={focus}
                name="title"
                required
                maxLength={1024}
                value={values.title}
                onChange={(event) => change({ title: event.target.value })}
              />
            </label>
            <PagedSelect
              label="Person"
              required
              initial={people}
              load={loadPeople}
              choice={values.person}
              onChoose={(person) => change({ person })}
            />
            <input
              type="hidden"
              name="person_id"
              value={values.person?.id ?? ""}
            />
            <label className="grid gap-1">
              Role type
              <select
                className="oc-field"
                name="kind"
                required
                value={values.kind}
                onChange={(event) => change({ kind: event.target.value })}
              >
                <option value="">Choose role type</option>
                {Object.entries(appointmentKinds).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {ending ? (
            <p className="self-end pb-2 text-text-secondary">
              Start date{" "}
              <time dateTime={values.startsOn}>{values.startsOn}</time>
            </p>
          ) : (
            <label className="grid gap-1">
              Start date
              <DatePicker
                name="starts_on"
                required
                min="0001-01-01"
                max="9999-12-31"
                className="w-full min-w-0"
                value={values.startsOn}
                onChange={(event) => change({ startsOn: event.target.value })}
              />
            </label>
          )}
          <label className="grid gap-1">
            {ending ? "End date" : "End date (optional)"}
            <DatePicker
              ref={ending ? focus : undefined}
              name="ends_on"
              required={ending}
              min={values.startsOn || "0001-01-01"}
              max="9999-12-31"
              className="w-full min-w-0"
              value={values.endsOn}
              onChange={(event) => change({ endsOn: event.target.value })}
            />
          </label>
        </div>
        <EvidencePicker
          choice={values.evidence}
          onChoose={(evidence) => change({ evidence })}
          loadDocuments={loadDocuments}
          loadVersions={loadVersions}
        />
        <input
          type="hidden"
          name="evidence"
          value={values.evidence?.id ?? ""}
        />
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={locked}>
          {submitLabels[mode]}
        </Button>
        <Link href={listHref} className="oc-button" data-variant="quiet">
          Back to appointments
        </Link>
      </div>
      <p role="status" className="text-text-secondary">
        {status}
      </p>
      {state === "stale" && (
        <a href={reloadHref} className="oc-button w-fit">
          Reload appointment
        </a>
      )}
    </form>
  );
}
