"use client";

import {
  agentHistoryDetailSchema,
  type AgentHistoryDetail,
  type WorkspaceScope,
} from "@opencharter/core";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AgentHistoryDetailView } from "../../../components/agent/history";
import type { listAgentHistoryRuns } from "../../../lib/agent/history/discovery/index";
import { workspacePages } from "../../../lib/workspace/routes";
import { historyPath, HistoryLink, RunList, selectionFor } from "./navigation";

type RunPage = Awaited<ReturnType<typeof listAgentHistoryRuns>>;
type Result =
  | { kind: "list"; result: RunPage }
  | { kind: "detail"; result: AgentHistoryDetail }
  | { kind: "unavailable" };

export function AgentRunHistory({
  companyId,
  workspaces,
}: {
  companyId: string;
  workspaces: readonly WorkspaceScope[];
}) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  if (pathname !== historyPath) return null;
  return (
    <SelectedHistory
      key={JSON.stringify([companyId, workspaces, query])}
      companyId={companyId}
      workspaces={workspaces}
      query={query}
    />
  );
}

function SelectedHistory({
  companyId,
  workspaces,
  query,
}: {
  companyId: string;
  workspaces: readonly WorkspaceScope[];
  query: string;
}) {
  const selection = selectionFor(workspaces, query);
  const input = selection && JSON.stringify({ companyId, ...selection });
  const [result, setResult] = useState<Result>();
  const pending = useRef<AbortController>(null);
  const signingOut = useRef(false);

  const clear = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    flushSync(() => setResult(undefined));
  }, []);

  useLayoutEffect(() => {
    if (!input) return;
    const isCurrentPage = () =>
      window.location.pathname === historyPath &&
      new URLSearchParams(window.location.search).toString() === query &&
      document.visibilityState === "visible";

    async function load() {
      if (
        signingOut.current ||
        !isCurrentPage() ||
        ("prerendering" in document && document.prerendering)
      )
        return;
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      const current = () => !controller.signal.aborted && isCurrentPage();
      try {
        const response = await fetch("/api/agent/history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          credentials: "same-origin",
          redirect: "error",
          signal: controller.signal,
          body: input,
        });
        if (!response.ok) throw new Error();
        const data = (await response.json()) as Exclude<
          Result,
          { kind: "unavailable" }
        >;
        if (!current()) return;
        const selected = selectionFor(workspaces, query);
        if (data.kind === "detail") {
          const detail = agentHistoryDetailSchema.parse(data.result);
          if (
            selected?.kind !== "detail" ||
            detail.runId !== selected.runId ||
            detail.task !== selected.task ||
            detail.workspace !== selected.workspace
          )
            throw new Error();
          setResult({ kind: "detail", result: detail });
        } else {
          if (
            data.kind !== "list" ||
            selected?.kind !== "list" ||
            !Array.isArray(data.result.runs) ||
            data.result.runs.some(
              (row) => row.workspace_scope !== selected.workspace,
            )
          )
            throw new Error();
          setResult(data);
        }
      } catch {
        if (current()) setResult({ kind: "unavailable" });
      }
    }

    function restore() {
      clear();
      void load();
    }

    function pageShow(event: PageTransitionEvent) {
      if (event.persisted) restore();
    }

    function submit(event: SubmitEvent) {
      if (
        event.target instanceof HTMLFormElement &&
        event.target.id === "workspace-sign-out"
      ) {
        signingOut.current = true;
        clear();
      }
    }

    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", pageShow);
    window.addEventListener("popstate", restore);
    document.addEventListener("visibilitychange", restore);
    document.addEventListener("prerenderingchange", restore);
    document.addEventListener("submit", submit, true);
    void load();
    return () => {
      pending.current?.abort();
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", pageShow);
      window.removeEventListener("popstate", restore);
      document.removeEventListener("visibilitychange", restore);
      document.removeEventListener("prerenderingchange", restore);
      document.removeEventListener("submit", submit, true);
    };
  }, [input, query, workspaces, clear]);

  return (
    <>
      <nav aria-label="Run history workspaces" className="flex flex-wrap gap-2">
        {workspaces.map((workspace) => (
          <HistoryLink
            key={workspace}
            query={{ workspace }}
            current={selection?.workspace === workspace}
            onNavigate={clear}
          >
            {workspacePages[workspace].label}
          </HistoryLink>
        ))}
      </nav>
      {selection?.kind === "detail" && (
        <HistoryLink
          query={{ workspace: selection.workspace }}
          onNavigate={clear}
        >
          Back to runs
        </HistoryLink>
      )}
      {!selection || result?.kind === "unavailable" ? (
        <p role="status">Run history is unavailable.</p>
      ) : !result ? (
        <p role="status">Loading run history…</p>
      ) : result.kind === "list" ? (
        <RunList
          page={result.result}
          workspace={selection.workspace}
          onNavigate={clear}
        />
      ) : (
        <AgentHistoryDetailView detail={result.result} />
      )}
    </>
  );
}
