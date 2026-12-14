"use client";

import { Button, Input } from "@opencharter/ui";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import type {
  DirectoryKind,
  DirectorySaveResult,
} from "../../../../lib/record/directory";

const notices = {
  invalid: "Enter a valid name of up to 200 characters.",
  duplicate:
    "An entry with this name already exists. Use the existing entry or enter a distinct name.",
  unavailable:
    "Could not save this entry. Check your Record access and try again.",
  stale:
    "This name changed while you were editing. Reload the current name before trying again.",
};

type State = DirectorySaveResult | { status: "idle" };
type SaveAction = (form: FormData) => Promise<DirectorySaveResult>;
type Draft = {
  name: string;
  originalName?: string;
  saveAction: SaveAction;
};

export function NameForm({
  kind,
  currentName,
  listHref,
  editHref,
  saveAction,
}: {
  kind: DirectoryKind;
  currentName?: string;
  listHref: string;
  editHref?: string;
  saveAction: SaveAction;
}) {
  const editing = currentName !== undefined;
  const action = `${editing ? "Rename" : "Add"} ${kind}`;
  const field = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  // Keep the draft and its server-bound revision together across RSC refreshes.
  const originalName = draft ? draft.originalName : currentName;
  const save = draft?.saveAction ?? saveAction;
  const [state, submit, pending] = useActionState<State, FormData>(
    async (_, form) => {
      const result = await save(form);
      if (result.status === "saved") setDraft(null);
      return result;
    },
    { status: "idle" },
  );
  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  let status = "";
  if (pending) status = "Saving…";
  else if (state.status === "saved")
    status = `${kind === "person" ? "Person" : "Organization"} ${editing ? "saved" : "added"}.`;
  else if (state.status !== "idle") status = notices[state.status];

  return (
    <form
      action={submit}
      aria-labelledby="directory-editor"
      className="grid max-w-xl gap-3"
    >
      <h2 id="directory-editor" className="text-base font-semibold">
        {action}
      </h2>
      {editing && (
        <p className="wrap-anywhere text-text-secondary">
          Current name: {originalName}
        </p>
      )}
      <label className="grid gap-1">
        {editing ? "New name" : "Name"}
        <Input
          ref={field}
          name="name"
          required
          maxLength={1024}
          value={draft?.name ?? originalName ?? ""}
          onChange={(event) =>
            setDraft({
              name: event.target.value,
              originalName,
              saveAction: save,
            })
          }
          readOnly={pending || state.status === "stale"}
          aria-invalid={
            !pending &&
            (state.status === "invalid" || state.status === "duplicate")
              ? true
              : undefined
          }
          aria-describedby="directory-save-status"
          autoComplete="off"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          type="submit"
          disabled={pending || state.status === "stale"}
        >
          {action}
        </Button>
        {editing && (
          <Link href={listHref} className="oc-button" data-variant="quiet">
            Back to list
          </Link>
        )}
      </div>
      <p
        id="directory-save-status"
        role="status"
        className="text-text-secondary"
      >
        {status}
      </p>
      {state.status === "stale" && editHref && (
        <a href={editHref} className="oc-button w-fit">
          Reload current name
        </a>
      )}
    </form>
  );
}
