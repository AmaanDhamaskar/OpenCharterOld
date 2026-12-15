"use client";

import { type FormEvent, type ReactNode, useState, useTransition } from "react";

export type SaveFormOutcome = {
  message?: string;
  content?: ReactNode;
  complete?: boolean;
};

export function SaveScenarioForm({
  action,
  label,
  button,
  children,
}: {
  action: (form: FormData) => Promise<SaveFormOutcome>;
  label: string;
  button: string;
  children?: ReactNode;
}) {
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<SaveFormOutcome | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setOutcome(null);
    startTransition(async () => {
      try {
        setOutcome(await action(form));
      } catch {
        setOutcome({
          message:
            "This request could not be verified. Check the private library before starting another save.",
          complete: true,
        });
      }
    });
  }

  return (
    <div className="grid min-w-0 gap-2" aria-busy={pending}>
      {!outcome?.complete && (
        <form method="post" aria-label={label} onSubmit={submit}>
          <fieldset disabled={pending} className="grid min-w-0 gap-2">
            {children}
            <button type="submit" className="oc-button justify-self-start">
              {button}
            </button>
          </fieldset>
        </form>
      )}
      <p role="status">{pending ? "Checking…" : outcome?.message}</p>
      {outcome?.content}
    </div>
  );
}
