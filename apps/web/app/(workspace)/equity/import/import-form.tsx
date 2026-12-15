"use client";

import { Button } from "@opencharter/ui";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  importMediaType,
  importMessages,
  validImportFiles,
  type ImportCode,
} from "../../../../lib/equity/import-contract";

type FailureNotice = { code: ImportCode; submissionId?: string };
type Notice = FailureNotice | { requestId: string };

export function ImportForm({
  digest,
  canReview,
}: {
  digest: string;
  canReview: boolean;
}) {
  const manifest = useRef<HTMLInputElement>(null);
  const siblings = useRef<HTMLInputElement>(null);
  const activity = useRef<AbortController | null>(null);
  const identity = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  useEffect(() => () => activity.current?.abort(), []);

  const code = notice && "code" in notice ? notice.code : undefined;
  const requestId =
    notice && "requestId" in notice ? notice.requestId : undefined;
  const locked =
    Boolean(requestId) ||
    code === "uncertain" ||
    code === "changed" ||
    code === "posted";

  function selectedFilesChanged() {
    identity.current = null;
    setNotice(undefined);
  }

  function clear() {
    if (manifest.current) manifest.current.value = "";
    if (siblings.current) siblings.current.value = "";
    identity.current = null;
    setNotice({ code: "cancelled" });
    manifest.current?.focus();
  }

  async function submit() {
    if (activity.current || locked) return;
    const selectedManifest = manifest.current?.files?.[0];
    if (!selectedManifest) {
      setNotice({ code: "invalid_request" });
      manifest.current?.focus();
      return;
    }
    const files = [
      selectedManifest,
      ...Array.from(siblings.current?.files ?? []),
    ];
    if (!validImportFiles(files)) {
      setNotice({ code: "invalid_files" });
      return;
    }

    const controller = new AbortController();
    const submissionId = (identity.current ??= crypto.randomUUID());
    activity.current = controller;
    setPending(true);
    setNotice(undefined);
    try {
      const header = JSON.stringify(
        files.map(({ name, size }) => ({ name, size })),
      );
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
        body: new Blob([header, "\n", ...files]),
        signal: controller.signal,
      });
      const result: unknown = await response.json();
      if (typeof result === "object" && result !== null) {
        if (
          response.status === 201 &&
          "requestId" in result &&
          typeof result.requestId === "string" &&
          /^[a-f0-9-]{36}$/u.test(result.requestId)
        ) {
          setNotice({ requestId: result.requestId });
          return;
        }
        if (
          !response.ok &&
          "code" in result &&
          typeof result.code === "string" &&
          Object.hasOwn(importMessages, result.code)
        ) {
          setNotice({ code: result.code as ImportCode, submissionId });
          return;
        }
      }
      setNotice({ code: "uncertain", submissionId });
    } catch {
      setNotice({ code: "uncertain", submissionId });
    } finally {
      activity.current = null;
      setPending(false);
    }
  }

  return (
    <section className="grid max-w-2xl gap-4" aria-label="OCF import">
      <p>
        Select the manifest and all JSON files it lists. An administrator
        reviews the proposed first ledger revision before deciding whether to
        post it.
      </p>
      <fieldset disabled={pending || locked} className="grid gap-3">
        <legend className="sr-only">OCF file selection</legend>
        <label className="grid gap-1">
          Manifest JSON file
          <input
            ref={manifest}
            type="file"
            accept=".json"
            aria-describedby="ocf-limits"
            onChange={selectedFilesChanged}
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
            onChange={selectedFilesChanged}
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
          disabled={pending || locked}
          onClick={submit}
        >
          Submit for review
        </Button>
        {pending ? (
          <Button type="button" onClick={() => activity.current?.abort()}>
            Cancel upload
          </Button>
        ) : (
          <Button type="button" disabled={locked} onClick={clear}>
            Clear selection
          </Button>
        )}
      </div>
      <div role="status" className="grid gap-2">
        {pending && <p>Validating the package and requesting review…</p>}
        {code && <p>{importMessages[code]}</p>}
        {requestId && (
          <p>
            Import pending administrator review. Request{" "}
            <span className="break-all font-mono">{requestId}</span>.
          </p>
        )}
        {code === "uncertain" && (
          <p>
            Submission{" "}
            <span className="break-all font-mono">
              {notice && "submissionId" in notice && notice.submissionId}
            </span>
            .
          </p>
        )}
      </div>
      {canReview && (requestId || code === "uncertain") && (
        <Link href="/equity/review" prefetch={false} className="oc-button">
          Open posting review
        </Link>
      )}
    </section>
  );
}
