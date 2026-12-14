"use client";

import { Button, Dialog, Textarea } from "@opencharter/ui";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { vaultFolderSchema } from "../../../lib/vault/browse-inputs";
import type { editVaultMetadata } from "../../../lib/vault/catalog-edit";
import type { VaultFolder } from "../../../lib/vault/paths";
import { folderLabels } from "./vault-metadata";

type Save = (fields: {
  title: string;
  folder: string;
  tags: string[];
}) => ReturnType<typeof editVaultMetadata>;
type Draft = { title: string; folder: string; tags: string; save: Save };
type Field = "title" | "folder" | "tags";

const errors = {
  invalid_request: "Check the title, folder and tags, then save again.",
  unauthenticated: "Sign in to edit this document.",
  not_found: "This document is unavailable for editing.",
  conflict:
    "The metadata or current version changed. Reload the document and review your edits before saving.",
  unavailable:
    "The save could not be confirmed. Reload the document to check whether your changes were saved.",
};
type Feedback = "idle" | "saving" | "saved" | keyof typeof errors;

const fieldErrors: Record<Field, string> = {
  title: "Enter a nonblank title of 1 to 255 characters.",
  folder: "Choose a folder.",
  tags: "Use distinct tags that follow the tag instructions. Tags that differ only by case or extra spaces count as duplicates.",
};

function invalidField(draft: Draft, tags: string[]): Field | undefined {
  if (
    !/[^ \t\n\r\v\f]/u.test(draft.title) ||
    [...draft.title].length > 255 ||
    draft.title.includes("\0") ||
    /[\uD800-\uDFFF]/u.test(draft.title)
  )
    return "title";
  if (!vaultFolderSchema.safeParse(draft.folder).success) return "folder";
  if (
    tags.length > 20 ||
    tags.some((tag) => tag.length > 128 || !/^[A-Za-z0-9 _-]+$/u.test(tag))
  )
    return "tags";
  const normalized = tags.map((tag) =>
    tag.trim().replace(/ +/gu, " ").toLowerCase(),
  );
  if (
    new Set(normalized).size !== tags.length ||
    normalized.some((tag) => tag.length > 48 || !/^[a-z0-9]/u.test(tag))
  )
    return "tags";
}

export function VaultEditForm({
  title,
  folder,
  tags,
  saveAction,
}: {
  title: string;
  folder: VaultFolder;
  tags: string[];
  saveAction: Save;
}) {
  const id = useId();
  const titleField = useRef<HTMLTextAreaElement>(null);
  const nextAction = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [feedback, setFeedback] = useState<Feedback>("idle");
  const [fieldError, setFieldError] = useState<Field>();
  const errorId = `${id}-error`;
  const canSave = feedback === "idle" || feedback === "invalid_request";
  const needsReload = !canSave && feedback !== "saving" && feedback !== "saved";
  const error =
    feedback === "idle" || feedback === "saving" || feedback === "saved"
      ? null
      : fieldError
        ? fieldErrors[fieldError]
        : errors[feedback];

  useEffect(() => {
    if (draft && (needsReload || feedback === "saved"))
      nextAction.current?.focus();
  }, [draft, feedback, needsReload]);

  function changeOpen(open: boolean) {
    if (submitting.current) return;
    if (open) {
      // Keep the fields and the action's render-time target together across refreshes.
      setDraft({ title, folder, tags: tags.join("\n"), save: saveAction });
    } else {
      setDraft(null);
      if (!needsReload) {
        setFeedback("idle");
        setFieldError(undefined);
      }
    }
  }

  function change(fields: Partial<Omit<Draft, "save">>) {
    setDraft((current) => current && { ...current, ...fields });
    setFeedback("idle");
    setFieldError(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !canSave || submitting.current) return;
    const tags = draft.tags.split("\n").filter(Boolean);
    const invalid = invalidField(draft, tags);
    if (invalid) {
      setFieldError(invalid);
      setFeedback("invalid_request");
      const field = event.currentTarget.elements.namedItem(invalid);
      if (field instanceof HTMLElement) field.focus();
      return;
    }

    submitting.current = true;
    setFeedback("saving");
    try {
      const result = await draft.save({
        title: draft.title,
        folder: draft.folder,
        tags,
      });
      setFeedback(result.ok ? "saved" : result.code);
    } catch {
      setFeedback("unavailable");
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Dialog
      open={draft !== null}
      onOpenChange={changeOpen}
      onOpenAutoFocus={(event) => {
        const first = needsReload ? nextAction.current : titleField.current;
        if (!first) return;
        event.preventDefault();
        first.focus();
      }}
      title="Edit metadata"
      description="These changes apply to the document across its versions."
      trigger={<Button>Edit metadata</Button>}
    >
      {draft && (
        <form className="grid min-w-0 gap-4" method="post" onSubmit={submit}>
          {!needsReload && feedback !== "saved" && (
            <fieldset className="grid min-w-0 gap-4" disabled={!canSave}>
              <div className="oc-stack">
                <label htmlFor={`${id}-title`}>Title</label>
                <Textarea
                  ref={titleField}
                  id={`${id}-title`}
                  name="title"
                  dir="auto"
                  rows={2}
                  required
                  maxLength={510}
                  aria-invalid={fieldError === "title" || undefined}
                  aria-describedby={
                    fieldError === "title"
                      ? `${id}-title-hint ${errorId}`
                      : `${id}-title-hint`
                  }
                  value={draft.title}
                  onChange={(event) => change({ title: event.target.value })}
                />
                <p id={`${id}-title-hint`}>
                  Enter a title of 1 to 255 characters.
                </p>
              </div>
              <div className="oc-stack">
                <label htmlFor={`${id}-folder`}>Folder</label>
                <select
                  className="oc-field"
                  id={`${id}-folder`}
                  name="folder"
                  aria-invalid={fieldError === "folder" || undefined}
                  aria-describedby={
                    fieldError === "folder" ? errorId : undefined
                  }
                  value={draft.folder}
                  onChange={(event) => change({ folder: event.target.value })}
                >
                  {vaultFolderSchema.options.map((folder) => (
                    <option key={folder} value={folder}>
                      {folderLabels[folder]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="oc-stack">
                <label htmlFor={`${id}-tags`}>Tags</label>
                <Textarea
                  id={`${id}-tags`}
                  name="tags"
                  dir="auto"
                  rows={3}
                  aria-invalid={fieldError === "tags" || undefined}
                  aria-describedby={
                    fieldError === "tags"
                      ? `${id}-tags-hint ${errorId}`
                      : `${id}-tags-hint`
                  }
                  value={draft.tags}
                  onChange={(event) => change({ tags: event.target.value })}
                />
                <p id={`${id}-tags-hint`}>
                  Enter up to 20 distinct tags, one per line. Use letters A–Z,
                  digits, spaces, hyphens and underscores. Start each tag with a
                  letter or digit. Tags are lowercased and extra spaces removed.
                  Each tag can have up to 128 characters before those changes
                  and 48 afterward. Clear the field to remove all tags.
                </p>
              </div>
            </fieldset>
          )}
          {error && (
            <p id={errorId} role="alert">
              {error}
            </p>
          )}
          {feedback === "saving" && <p role="status">Saving changes.</p>}
          {feedback === "saved" && <p role="status">Changes saved.</p>}
          <div className="flex flex-wrap gap-2">
            {needsReload && (
              <Button
                ref={nextAction}
                variant="primary"
                onClick={() => {
                  if (feedback === "unauthenticated")
                    window.location.assign("/sign-in");
                  else window.location.reload();
                }}
              >
                {feedback === "unauthenticated" ? "Sign in" : "Reload document"}
              </Button>
            )}
            {feedback === "saved" ? (
              <Button ref={nextAction} onClick={() => changeOpen(false)}>
                Done
              </Button>
            ) : (
              <>
                {!needsReload && (
                  <Button type="submit" variant="primary" disabled={!canSave}>
                    Save changes
                  </Button>
                )}
                <Button
                  disabled={feedback === "saving"}
                  onClick={() => changeOpen(false)}
                >
                  {needsReload ? "Dismiss" : "Cancel"}
                </Button>
              </>
            )}
          </div>
        </form>
      )}
    </Dialog>
  );
}
