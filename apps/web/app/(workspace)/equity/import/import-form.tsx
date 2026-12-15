"use client";

import { Button } from "@opencharter/ui";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import {
  importMediaType,
  importMessages,
  importStatusCodes,
  validImportFiles,
  type ImportCode,
} from "../../../../lib/equity/import-contract";

const hexDigest = z.string().regex(/^[a-f0-9]{64}$/u);
const retryAttempt = z.strictObject({
  submissionId: z.uuid(),
  digest: hexDigest,
  fingerprint: hexDigest,
});
type Attempt = z.infer<typeof retryAttempt>;

const reply = z.union([
  z.strictObject({ submissionId: z.uuid(), requestId: z.uuid() }),
  z.strictObject({
    submissionId: z.uuid(),
    code: z.custom<ImportCode>(
      (value) =>
        typeof value === "string" && Object.hasOwn(importMessages, value),
    ),
  }),
]);

function storageSnapshot(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function subscribeToStorage(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}

function restoreAttempt(saved: string | null | undefined) {
  if (!saved) return null;
  try {
    const parsed = retryAttempt.safeParse(JSON.parse(saved));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function fingerprint(body: Blob, submissionId: string) {
  const bytes = await new Blob([submissionId, body]).arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function ImportForm({
  digest,
  retryScope,
  canReview,
  canSubmit,
}: {
  digest: string;
  retryScope: string;
  canReview: boolean;
  canSubmit: boolean;
}) {
  const manifest = useRef<HTMLInputElement>(null);
  const siblings = useRef<HTMLInputElement>(null);
  const activity = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [requestId, setRequestId] = useState<string>();
  const [attempt, setAttempt] = useState<Attempt | null>();
  useEffect(() => () => activity.current?.abort(), []);

  const key = `opencharter.equity.import:${retryScope}`;
  const saved = useSyncExternalStore(
    subscribeToStorage,
    () => storageSnapshot(key),
    () => undefined,
  );
  const previous = attempt === undefined ? restoreAttempt(saved) : attempt;
  const ready =
    saved !== undefined &&
    canSubmit &&
    (!previous || previous.digest === digest) &&
    !requestId;

  function clear() {
    if (manifest.current) manifest.current.value = "";
    if (siblings.current) siblings.current.value = "";
    setMessage(previous ? undefined : importMessages.cancelled);
    manifest.current?.focus();
  }

  async function submit() {
    if (activity.current || !ready) return;
    const selectedManifest = manifest.current?.files?.[0];
    if (!selectedManifest) {
      setMessage(importMessages.invalid_request);
      manifest.current?.focus();
      return;
    }
    const selectedSiblings = Array.from(siblings.current?.files ?? []);
    selectedSiblings.sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    const files = [selectedManifest, ...selectedSiblings];
    if (!validImportFiles(files)) {
      setMessage(importMessages.invalid_files);
      return;
    }

    const controller = new AbortController();
    const signal = controller.signal;
    activity.current = controller;
    setPending(true);
    setMessage(undefined);
    let sent = false;
    try {
      const header = JSON.stringify(
        files.map(({ name, size }) => ({ name, size })),
      );
      const body = new Blob([header, "\n", ...files]);
      const submissionId = previous?.submissionId ?? crypto.randomUUID();
      const hash = await fingerprint(body, submissionId);
      signal.throwIfAborted();
      if (previous && previous.fingerprint !== hash) {
        setMessage(
          "Select the original manifest and unchanged files to retry this submission.",
        );
        return;
      }

      const current = { submissionId, digest, fingerprint: hash };
      sessionStorage.setItem(key, JSON.stringify(current));
      setAttempt(current);
      sent = true;
      const response = await fetch("/api/equity/import", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: {
          "Content-Type": importMediaType,
          "X-Equity-Selection": digest,
          "X-Equity-Submission": submissionId,
        },
        body,
        signal,
      });
      const result = reply.safeParse(await response.json());
      if (!result.success || result.data.submissionId !== submissionId) return;
      if ("requestId" in result.data) {
        if (response.status !== 201) return;
        sessionStorage.removeItem(key);
        setAttempt(null);
        setRequestId(result.data.requestId);
      } else {
        const { code } = result.data;
        if (response.status !== importStatusCodes[code] || code === "uncertain")
          return;
        // A refusal on this retry does not resolve an earlier attempt.
        if (!previous) {
          sessionStorage.removeItem(key);
          setAttempt(null);
        }
        setMessage(importMessages[code]);
      }
    } catch {
      if (!sent) {
        setMessage(
          signal.aborted
            ? importMessages.cancelled
            : "The browser could not prepare a recoverable upload. Try again.",
        );
      }
    } finally {
      activity.current = null;
      setPending(false);
    }
  }

  if (!canSubmit && !previous) return null;

  return (
    <section className="grid max-w-2xl gap-4" aria-label="OCF import">
      {canSubmit && (
        <>
          <p>
            Select the manifest and all JSON files it lists. An administrator
            reviews the proposed first ledger revision before deciding whether
            to post it.
          </p>
          <fieldset disabled={pending || !ready} className="grid gap-3">
            <legend className="sr-only">OCF file selection</legend>
            <label className="grid gap-1">
              Manifest JSON file
              <input
                ref={manifest}
                type="file"
                accept=".json"
                aria-describedby="ocf-limits"
                onChange={() => setMessage(undefined)}
              />
            </label>
            <label className="grid gap-1">
              Sibling JSON files
              <input
                ref={siblings}
                type="file"
                accept=".json"
                multiple
                aria-describedby="ocf-limits"
                onChange={() => setMessage(undefined)}
              />
            </label>
            <p id="ocf-limits" className="text-text-secondary">
              OCF v1.2.1 · Up to 64 files · 8 MiB per file · 16 MiB total
            </p>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="primary"
              disabled={pending || !ready}
              onClick={submit}
            >
              {previous && !pending
                ? "Retry exact submission"
                : "Submit for review"}
            </Button>
            {pending ? (
              <Button type="button" onClick={() => activity.current?.abort()}>
                Cancel upload
              </Button>
            ) : (
              <Button type="button" disabled={!ready} onClick={clear}>
                Clear selection
              </Button>
            )}
          </div>
        </>
      )}
      <div role="status" className="grid gap-2">
        {pending && <p>Validating the package and requesting review…</p>}
        {message && <p>{message}</p>}
        {requestId && (
          <p>
            Import pending administrator review. Request{" "}
            <span className="break-all font-mono">{requestId}</span>.
          </p>
        )}
        {previous && !pending && (
          <>
            <p>{importMessages.uncertain}</p>
            <p>
              Submission{" "}
              <span className="break-all font-mono">
                {previous.submissionId}
              </span>
            </p>
            <p>
              {ready
                ? "You can retry in this tab using the original manifest and files."
                : "The original Equity access and ledger revision are required to retry."}
            </p>
          </>
        )}
      </div>
      {canReview && (requestId || (previous && !pending)) && (
        <Link href="/equity/review" prefetch={false} className="oc-button">
          Open posting review
        </Link>
      )}
    </section>
  );
}
