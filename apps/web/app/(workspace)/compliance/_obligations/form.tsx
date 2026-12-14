"use client";

import { Button } from "@opencharter/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useActionState,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { obligationPath } from "./model";
import type { WriteResult } from "./writes";

export type WriteObligation = (form: FormData) => Promise<WriteResult>;

const notices = {
  invalid_request: "Check the obligation fields and try again.",
  owner_unavailable: "Choose an eligible owner.",
  evidence_unavailable: "Choose an available Compliance evidence version.",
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
  disabled,
}: {
  children: ReactNode;
  submitLabel: string;
  backHref: string;
  reloadLabel: string;
  writeAction: WriteObligation;
  disabled?: boolean;
}) {
  // Keep the server's displayed revision paired with this editor until a full reload.
  const [write] = useState(() => writeAction);
  const submitting = useRef(false);
  const router = useRouter();
  const [result, submit, pending] = useActionState<
    WriteResult["status"] | "idle",
    FormData
  >(async (_, form) => {
    const saved = await write(form).catch((): WriteResult => ({
      status: "unavailable",
    }));
    if (saved.status === "saved") router.replace(obligationPath(saved.id));
    submitting.current = false;
    return saved.status;
  }, "idle");

  const reload = result === "conflict" || result === "unavailable";
  const locked =
    pending ||
    reload ||
    result === "forbidden" ||
    result === "unauthenticated" ||
    result === "not_found" ||
    result === "saved";

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || disabled || submitting.current) return;
    submitting.current = true;
    const form = new FormData(event.currentTarget);
    startTransition(() => submit(form));
  }

  return (
    <form
      method="post"
      onSubmit={handleSubmit}
      aria-label={submitLabel}
      className="grid max-w-xl gap-3"
    >
      <fieldset disabled={locked} className="grid min-w-0 gap-4">
        {children}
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
          : result === "idle" || result === "saved"
            ? ""
            : notices[result]}
      </p>
      {reload && (
        <a href={backHref} className="oc-button w-fit">
          {reloadLabel}
        </a>
      )}
    </form>
  );
}
