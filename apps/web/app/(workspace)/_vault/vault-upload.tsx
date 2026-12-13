"use client";

import type { WorkspaceScope } from "@opencharter/core";
import { Button, Dialog, Input } from "@opencharter/ui";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { vaultFolderSchema } from "../../../lib/vault/browse-inputs";
import { vaultPath, type VaultFolder } from "../../../lib/vault/paths";
import {
  uploadFileLimit,
  vaultUploadTitleSchema,
} from "../../../lib/vault/upload-fields";
import {
  prepareVaultUpload,
  type UploadIdentity,
  type UploadSelection,
} from "../../../lib/vault/upload-request";
import { workspacePages } from "../../../lib/workspace/routes";
import {
  VaultCreateFields,
  type VaultDestination,
} from "./vault-create-fields";

type UploadOptions = { scope: WorkspaceScope } & (
  | { mode: "create"; folder?: VaultFolder; destinations: VaultDestination[] }
  | {
      mode: "append";
      documentId: string;
      headVersionId: string;
      headVersionNumber: number;
      privileged: boolean;
    }
);

type Field = "title" | "folder" | "file";
type Feedback =
  | { kind: "idle" | "busy" | "retry" | "saved" }
  | { kind: "error"; message: string; field?: Field }
  | { kind: "reload"; message: string; signIn?: boolean };

const rejectedFiles: Partial<Record<number, string>> = {
  400: "The upload was rejected. Check the file and try again.",
  413: "The file exceeded the upload or inspection limit. Choose a smaller file.",
  415: "Choose a supported PDF, DOCX or PPTX file.",
};

export function VaultUpload({
  identity,
  options,
}: {
  identity: UploadIdentity;
  options: UploadOptions;
}) {
  const id = useId();
  const [opened, setOpened] = useState<{
    options: UploadOptions;
    identity: UploadIdentity;
  } | null>(null);
  const [feedback, setFeedback] = useState<Feedback>({ kind: "idle" });
  const submission =
    useRef<Awaited<ReturnType<typeof prepareVaultUpload>>>(undefined);
  const attempt = useRef<AbortController>(undefined);
  const titleField = useRef<HTMLInputElement>(null);
  const fileField = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      attempt.current?.abort();
      attempt.current = undefined;
      submission.current = undefined;
    },
    [],
  );

  const current = opened?.options ?? options;
  const create = current.mode === "create";
  const heading = create ? "Upload document" : "Upload new version";
  const { kind } = feedback;
  const locked = kind === "busy" || kind === "retry";

  function close() {
    if (attempt.current || kind === "saved") return;
    submission.current = undefined;
    setOpened(null);
    setFeedback((current) =>
      current.kind === "reload" ? current : { kind: "idle" },
    );
  }

  function changeOpen(next: boolean) {
    if (next) {
      setOpened({ options, identity });
    } else if (!attempt.current && !locked && kind !== "saved") {
      close();
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !opened ||
      attempt.current ||
      kind === "busy" ||
      kind === "reload" ||
      kind === "saved"
    )
      return;
    const form = event.currentTarget;
    const previous = submission.current;
    let draft: { file: File; selection: UploadSelection } | undefined;

    function invalid(field: Field, message: string) {
      setFeedback({ kind: "error", field, message });
      const input = form.elements.namedItem(field);
      if (input instanceof HTMLElement) input.focus();
    }

    // A retry comes directly from the submitted body in memory.
    if (!previous) {
      let selection: UploadSelection;
      if (current.mode === "create") {
        const fields = new FormData(form);
        const title = vaultUploadTitleSchema.safeParse(fields.get("title"));
        const folder = vaultFolderSchema.safeParse(fields.get("folder"));
        const destination = current.destinations.find(
          (entry) => entry.scope === fields.get("workspace"),
        );
        if (!title.success)
          return invalid("title", "Enter a title of 1 to 255 characters.");
        if (!folder.success) return invalid("folder", "Choose a folder.");
        if (!destination) return;
        selection = {
          mode: "create",
          workspaceScope: destination.scope,
          title: title.data,
          folder: folder.data,
          privileged: destination.canMarkPrivileged && fields.has("privileged"),
        };
      } else {
        selection = {
          mode: "append",
          workspaceScope: current.scope,
          documentId: current.documentId,
          expectedVersionId: current.headVersionId,
        };
      }
      const file = fileField.current?.files?.[0];
      if (!file?.size) return invalid("file", "Choose a nonempty file.");
      if (file.size > uploadFileLimit)
        return invalid("file", "Choose a file no larger than 8 MiB.");
      draft = { file, selection };
    }

    const controller = new AbortController();
    attempt.current = controller;
    setFeedback({ kind: "busy" });
    let result = 0;
    try {
      if (draft)
        submission.current = await prepareVaultUpload(
          draft.file,
          opened.identity,
          draft.selection,
          controller.signal,
        );
      if (!controller.signal.aborted && submission.current)
        result = await submission.current.send(controller.signal);
    } catch {
      if (submission.current) result = 503;
    }
    if (attempt.current !== controller) return;
    attempt.current = undefined;

    const sent = submission.current;
    if (result === 200 && sent && !controller.signal.aborted) {
      submission.current = undefined;
      setFeedback({ kind: "saved" });
      window.location.assign(sent.historyPath);
      return;
    }

    if (
      sent &&
      (controller.signal.aborted ||
        ![400, 401, 403, 404, 409, 413, 415].includes(result))
    ) {
      setFeedback({ kind: "retry" });
      return;
    }

    submission.current = undefined;
    if (result === 409) {
      setFeedback({
        kind: "reload",
        message: create
          ? "This upload conflicts with an existing record. Reload the vault to try again."
          : "This upload conflicts with the current version. Reload the document to try again.",
      });
    } else if (result === 401 || result === 403 || result === 404) {
      setFeedback({
        kind: "reload",
        signIn: result === 401,
        message:
          result === 401
            ? "Sign in to upload files."
            : "You no longer have access to upload here. Reload to check your access.",
      });
    } else if (previous) {
      setFeedback({
        kind: "reload",
        message: "Reload to check whether the upload was saved.",
      });
    } else {
      setFeedback({
        kind: "error",
        message:
          rejectedFiles[result] ??
          (controller.signal.aborted
            ? "Upload stopped. You can try again."
            : "The file could not be read. Choose it again."),
      });
    }
  }

  function reload() {
    if (feedback.kind === "reload" && feedback.signIn) {
      window.location.assign("/sign-in");
    } else if (current.mode === "append") {
      window.location.assign(
        vaultPath(current.scope, {
          documentId: current.documentId,
        }),
      );
    } else {
      window.location.reload();
    }
  }

  const errorField = feedback.kind === "error" ? feedback.field : undefined;
  const errorId = `${id}-error`;
  const fileHintId = `${id}-file-hint`;
  return (
    <Dialog
      open={opened !== null}
      onOpenChange={changeOpen}
      onOpenAutoFocus={(event) => {
        const first = create ? titleField.current : fileField.current;
        if (!first) return;
        event.preventDefault();
        first.focus();
      }}
      title={heading}
      description={
        current.mode === "create"
          ? "Add a file to a workspace vault."
          : `Add a version after version ${current.headVersionNumber}. It will use the same workspace and visibility.`
      }
      trigger={<Button variant="primary">{heading}</Button>}
    >
      {opened && (
        <form
          className="grid min-w-0 gap-4"
          method="post"
          onSubmit={submit}
          onChange={() => {
            if (feedback.kind === "error") setFeedback({ kind: "idle" });
          }}
        >
          {kind !== "reload" && kind !== "saved" && (
            <fieldset disabled={locked} className="grid min-w-0 gap-4">
              {current.mode === "create" ? (
                <VaultCreateFields
                  destinations={current.destinations}
                  defaultScope={current.scope}
                  folder={current.folder}
                  locked={locked}
                  titleRef={titleField}
                  errorField={errorField}
                  errorId={errorId}
                />
              ) : (
                <p>
                  {workspacePages[current.scope].label}
                  {current.privileged && " · Privileged"}
                </p>
              )}
              <label className="oc-stack">
                File
                <Input
                  ref={fileField}
                  name="file"
                  type="file"
                  accept=".pdf,.docx,.pptx"
                  aria-required="true"
                  aria-invalid={errorField === "file" || undefined}
                  aria-describedby={
                    errorField === "file"
                      ? `${fileHintId} ${errorId}`
                      : fileHintId
                  }
                />
              </label>
              <p id={fileHintId}>PDF, DOCX or PPTX, up to 8 MiB.</p>
            </fieldset>
          )}
          {kind === "busy" && <p role="status">Uploading file.</p>}
          {kind === "saved" && (
            <p role="status">Upload saved. Opening version history.</p>
          )}
          {kind === "retry" && (
            <p role="alert">
              The upload may have finished. Retry the same upload to confirm.
            </p>
          )}
          {(feedback.kind === "error" || feedback.kind === "reload") && (
            <p id={errorId} role="alert">
              {feedback.message}
            </p>
          )}
          {kind !== "saved" && (
            <div className="flex flex-wrap gap-2">
              {feedback.kind === "reload" ? (
                <Button variant="primary" onClick={reload}>
                  {feedback.signIn
                    ? "Sign in"
                    : create
                      ? "Reload vault"
                      : "Reload document"}
                </Button>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  aria-disabled={kind === "busy" || undefined}
                >
                  {kind === "retry" ? "Retry upload" : heading}
                </Button>
              )}
              {kind === "busy" ? (
                <Button onClick={() => attempt.current?.abort()}>
                  Stop waiting
                </Button>
              ) : (
                <Button onClick={close}>
                  {kind === "retry" ? "Discard upload" : "Cancel"}
                </Button>
              )}
            </div>
          )}
        </form>
      )}
    </Dialog>
  );
}
