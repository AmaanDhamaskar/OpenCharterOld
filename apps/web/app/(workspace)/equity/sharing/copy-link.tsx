"use client";

import { type ReactNode, useState, useTransition } from "react";
import { SaveScenarioForm, type SaveFormOutcome } from "../simulator/save-form";

export function CopyScenarioLink({
  getLink,
}: {
  getLink: () => Promise<string | null>;
}) {
  const [link, setLink] = useState("");
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  function copy() {
    setLink("");
    setMessage("");
    startTransition(async () => {
      let path: string | null = null;
      try {
        path = await getLink();
      } catch {
        // An unverified response cannot supply a link.
      }
      if (!path) {
        setMessage("An approved link is unavailable.");
        return;
      }
      const url = new URL(path, window.location.origin).href;
      setLink(url);
      try {
        await navigator.clipboard.writeText(url);
        setMessage("Approved link copied.");
      } catch {
        setMessage("Select and copy the approved link.");
      }
    });
  }

  return (
    <div className="grid min-w-0 gap-2">
      <button
        type="button"
        className="oc-button justify-self-start"
        disabled={pending}
        onClick={copy}
      >
        Copy approved link
      </button>
      <p role="status">{pending ? "Checking access…" : message}</p>
      {link && (
        <label className="grid gap-1">
          Approved recipient link
          <input className="oc-input" readOnly value={link} />
        </label>
      )}
    </div>
  );
}

export function ShareReceiptControls({
  status,
  reviewApproval,
  revocation,
}: {
  status: ReactNode;
  reviewApproval?: () => Promise<SaveFormOutcome>;
  revocation?: ReactNode;
}) {
  const [revoking, setRevoking] = useState(false);
  if (revoking) return revocation;

  const summary = (
    <>
      {status}
      {revocation && (
        <button
          type="button"
          className="oc-button justify-self-start"
          onClick={() => setRevoking(true)}
        >
          Review revocation
        </button>
      )}
    </>
  );

  return reviewApproval ? (
    <SaveScenarioForm
      label="Review approval"
      button="Review approval"
      action={reviewApproval}
    >
      {summary}
    </SaveScenarioForm>
  ) : (
    summary
  );
}
