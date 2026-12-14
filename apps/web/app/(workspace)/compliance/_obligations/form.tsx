"use client";

import { Button } from "@opencharter/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { obligationPath } from "./model";
import {
  validateObligationForm,
  type FieldErrors,
  type FormMode,
} from "./validation";
import type { WriteResult } from "./writes";

export type WriteObligation = (form: FormData) => Promise<WriteResult>;

const notices = {
  invalid_request:
    "The form could not be submitted. Reload the page and try again.",
  invalid_fields: "Correct the marked fields and try again.",
  conflict: "This obligation changed. Reload it before submitting again.",
  unauthenticated: "Sign in to access Compliance.",
  forbidden: "Compliance access is unavailable.",
  not_found: "The obligation is unavailable in the current company.",
  unavailable:
    "The change could not be confirmed. Open the current record before trying again.",
};

export function ObligationForm({
  children,
  submitLabel,
  backHref,
  reloadLabel,
  writeAction,
  mode,
  disabled,
}: {
  children: (errors: FieldErrors) => ReactNode;
  submitLabel: string;
  backHref: string;
  reloadLabel: string;
  writeAction: WriteObligation;
  mode: FormMode;
  disabled?: boolean;
}) {
  // Keep the server's displayed revision paired with this editor until a full reload.
  const [write] = useState(() => writeAction);
  const submitting = useRef(false);
  const formElement = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const [result, submit, pending] = useActionState<
    WriteResult | { status: "idle" },
    FormData
  >(
    async (_, form) => {
      const validation = validateObligationForm(form, mode);
      if (validation.status === "invalid_fields") {
        submitting.current = false;
        return validation;
      }

      const saved = await write(form).catch((): WriteResult => ({
        status: "unavailable",
      }));
      if (saved.status === "saved") router.replace(obligationPath(saved.id));
      submitting.current = false;
      return saved;
    },
    { status: "idle" },
  );

  const { status } = result;
  useEffect(() => {
    if (!pending && result.status === "invalid_fields")
      formElement.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
  }, [pending, result]);

  const reload = status === "conflict" || status === "unavailable";
  const locked =
    pending ||
    reload ||
    status === "forbidden" ||
    status === "unauthenticated" ||
    status === "not_found" ||
    status === "saved";

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || disabled || submitting.current) return;
    submitting.current = true;
    const form = new FormData(event.currentTarget);
    startTransition(() => submit(form));
  }

  return (
    <form
      ref={formElement}
      method="post"
      noValidate
      onSubmit={handleSubmit}
      aria-label={submitLabel}
      className="grid max-w-xl gap-3"
    >
      <fieldset disabled={locked} className="grid min-w-0 gap-4">
        {children(result.status === "invalid_fields" ? result.errors : {})}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={locked || disabled}>
          {submitLabel}
        </Button>
        <Link
          href={backHref}
          prefetch={false}
          className="oc-button"
          data-variant="quiet"
        >
          Cancel
        </Link>
      </div>
      <p role="status" className="text-text-secondary">
        {pending
          ? "Saving…"
          : status === "idle" || status === "saved"
            ? ""
            : notices[status]}
      </p>
      {reload && (
        <a href={backHref} className="oc-button w-fit">
          {reloadLabel}
        </a>
      )}
    </form>
  );
}
