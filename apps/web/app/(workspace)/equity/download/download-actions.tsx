"use client";

import { Button } from "@opencharter/ui";
import { useEffect, useRef, useState } from "react";
import {
  type DownloadFormat,
  downloadEndpoint,
  downloadFormats,
} from "../../../../lib/equity/download-contract";

const unavailable = "The download is unavailable. Try again.";
const messages = {
  401: "Sign in again to download Equity records.",
  403: "Your current access does not allow Equity downloads.",
  409: "The ledger or your access changed. Reload this page to download.",
} as const;

const formats = [
  {
    format: "ocf",
    title: "OCF package",
    description:
      "The complete posted ledger in a ZIP of Open Cap Format files.",
  },
  {
    format: "csv",
    title: "Outstanding shares CSV",
    description:
      "Outstanding shares by stakeholder and class as of the download date in UTC.",
  },
] as const;

export function DownloadActions({
  revision,
  digest,
}: {
  revision: string;
  digest: string;
}) {
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function download(format: DownloadFormat) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setWorking(true);
    setError("");
    setStatus("Preparing download…");

    try {
      const response = await fetch(downloadEndpoint, {
        method: "POST",
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
        headers: {
          "X-Equity-Format": format,
          "X-Equity-Revision": revision,
          "X-Equity-Selection": digest,
        },
        signal: controller.signal,
      });
      const code = response.status;
      if (code !== 200) {
        void response.body?.cancel().catch(() => {});
        setError(
          code === 401 || code === 403 || code === 409
            ? messages[code]
            : unavailable,
        );
        return;
      }

      const { name, mediaType } = downloadFormats[format];
      if (
        response.headers.get("Content-Type") !== mediaType ||
        response.headers.get("Content-Disposition") !==
          `attachment; filename="${name}"` ||
        response.headers.get("X-Equity-Revision") !== revision
      ) {
        void response.body?.cancel().catch(() => {});
        setError(unavailable);
        return;
      }
      const blob = await response.blob();
      controller.signal.throwIfAborted();
      if (!blob.size) {
        setError(unavailable);
        return;
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
      setStatus(`Download started for ledger revision ${revision}.`);
    } catch {
      if (!controller.signal.aborted) setError(unavailable);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) {
        setWorking(false);
        setStatus((current) =>
          current === "Preparing download…" ? "" : current,
        );
      }
    }
  }

  return (
    <>
      <div className="divide-y divide-outline-subtle rounded-card border border-outline-subtle">
        {formats.map(({ format, title, description }) => (
          <section
            key={format}
            aria-labelledby={`equity-download-${format}`}
            className="grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-center"
          >
            <div className="grid gap-1">
              <h2 id={`equity-download-${format}`} className="font-semibold">
                {title}
              </h2>
              <p className="text-text-secondary">{description}</p>
            </div>
            <Button
              variant={format === "ocf" ? "primary" : "secondary"}
              className="w-fit"
              aria-disabled={working}
              onClick={() => void download(format)}
            >
              Download {title}
            </Button>
          </section>
        ))}
      </div>
      <p role="status" className="text-text-secondary">
        {status}
      </p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {error === messages[409] && (
        <Button
          variant="quiet"
          className="w-fit"
          onClick={() => window.location.reload()}
        >
          Reload page
        </Button>
      )}
    </>
  );
}
