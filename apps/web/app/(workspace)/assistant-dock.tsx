"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import {
  AssistantPanel,
  type AssistantWorkspace,
} from "../../components/agent";
import {
  AssistantSourceViewer,
  useOpenAssistantCitation,
} from "../../components/agent/source";
import { createAssistantBrowserTransport } from "../../lib/agent/browser-transport.ts";
import { assistantOptionsResponseSchema } from "../../lib/agent/options-response.ts";

type Options =
  | { status: "ready"; workspaces: readonly AssistantWorkspace[] }
  | { status: "denied" | "unavailable" };

export function AssistantDock({
  pathname,
  reload,
}: {
  pathname: string;
  reload: number;
}) {
  const search = useSearchParams();
  const route = JSON.stringify([pathname, search.toString(), reload]);
  return <AuthorizedAssistant key={route} />;
}

function AuthorizedAssistant() {
  const [options, setOptions] = useState<Options>();

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(12_000),
    ]);

    async function load() {
      try {
        const response = await fetch("/api/agent/options", {
          cache: "no-store",
          credentials: "same-origin",
          redirect: "error",
          signal,
        });
        if (response.status === 401 || response.status === 403) {
          if (!signal.aborted) setOptions({ status: "denied" });
          return;
        }
        if (!response.ok) throw new Error();
        const { workspaces } = assistantOptionsResponseSchema.parse(
          await response.json(),
        );
        if (!signal.aborted) setOptions({ status: "ready", workspaces });
      } catch {
        if (!controller.signal.aborted) setOptions({ status: "unavailable" });
      }
    }

    void load();
    return () => controller.abort();
  }, []);

  if (!options) return <p role="status">Checking assistant access…</p>;
  if (options.status === "denied")
    return <p role="status">Assistant access is unavailable.</p>;
  if (options.status !== "ready")
    return <p role="status">Could not check assistant access.</p>;

  return <ConnectedAssistant workspaces={options.workspaces} />;
}

function ConnectedAssistant({
  workspaces,
}: {
  workspaces: readonly AssistantWorkspace[];
}) {
  // This component remounts when the route or authorized panel context changes.
  const contextKey = useId();
  const [browser] = useState(createAssistantBrowserTransport);
  useEffect(() => browser.reset, [browser]);

  return (
    <AssistantSourceViewer
      contextKey={contextKey}
      loadSource={browser.loadSource}
    >
      <AssistantWithCitations
        contextKey={contextKey}
        browser={browser}
        workspaces={workspaces}
      />
    </AssistantSourceViewer>
  );
}

function AssistantWithCitations({
  contextKey,
  browser,
  workspaces,
}: {
  contextKey: string;
  browser: ReturnType<typeof createAssistantBrowserTransport>;
  workspaces: readonly AssistantWorkspace[];
}) {
  const onOpenCitation = useOpenAssistantCitation();
  return (
    <AssistantPanel
      contextKey={contextKey}
      workspaces={workspaces}
      transport={browser.transport}
      onOpenCitation={onOpenCitation}
      closureLink={
        <Link
          href="/compliance?status=open"
          prefetch={false}
          className="w-fit wrap-anywhere text-accent underline underline-offset-2"
        >
          Choose an obligation to propose closure
        </Link>
      }
    />
  );
}
