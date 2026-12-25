import type { WorkspaceScope } from "@opencharter/core";
import Link from "next/link";
import type { ReactNode } from "react";
import { UtcTime } from "../../../components/agent/results/presentation";
import type { listAgentHistoryRuns } from "../../../lib/agent/history/discovery/index";
import {
  historyRunStatuses,
  historyTasks,
} from "../../../lib/agent/history/labels";

export const historyPath = "/agent-history";

export function selectionFor(
  workspaces: readonly WorkspaceScope[],
  query: string,
) {
  const params = new URLSearchParams(query);
  const workspace = params.has("workspace")
    ? workspaces.find((scope) => scope === params.get("workspace"))
    : workspaces[0];
  if (!workspace) return;
  if (params.has("runId") || params.has("task")) {
    if (params.size !== 3 || !params.has("workspace")) return;
    const runId = params.get("runId");
    const task = params.get("task");
    if (runId && task)
      return { kind: "detail", workspace, runId, task } as const;
    return;
  }
  if (params.size <= 1 && (!params.size || params.has("workspace")))
    return { kind: "list", workspace } as const;
  const createdAt = params.get("createdAt");
  const runId = params.get("afterRunId");
  if (params.size === 3 && params.has("workspace") && createdAt && runId)
    return { kind: "list", workspace, after: { createdAt, runId } } as const;
}

export function HistoryLink({
  children,
  query,
  current,
  onNavigate,
}: {
  children: ReactNode;
  query: Record<string, string>;
  current?: boolean;
  onNavigate: () => void;
}) {
  const href = historyPath + "?" + new URLSearchParams(query);
  return (
    <Link
      href={href}
      prefetch={false}
      aria-current={current ? "page" : undefined}
      className="oc-button w-fit"
      onNavigate={(event) => {
        if (window.location.pathname + window.location.search === href) {
          event.preventDefault();
          return;
        }
        onNavigate();
      }}
    >
      {children}
    </Link>
  );
}

export function RunList({
  page,
  workspace,
  onNavigate,
}: {
  page: Awaited<ReturnType<typeof listAgentHistoryRuns>>;
  workspace: WorkspaceScope;
  onNavigate: () => void;
}) {
  return (
    <section aria-label="Runs you started" className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2>Runs you started</h2>
        <button
          className="oc-button"
          onClick={() => window.location.reload()}
          type="button"
        >
          Refresh history
        </button>
      </div>
      {page.runs.length === 0 && <p>No runs are available on this page.</p>}
      <ul className="grid gap-2">
        {page.runs.map((row) => (
          <li
            key={row.run_id}
            className="oc-card grid min-w-0 justify-items-start gap-1"
          >
            <HistoryLink
              query={{ workspace, task: row.task, runId: row.run_id }}
              onNavigate={onNavigate}
            >
              {historyTasks[row.task]}
              <span className="sr-only"> · {row.run_id}</span>
            </HistoryLink>
            <p>
              {historyRunStatuses[row.status]} ·{" "}
              <UtcTime timestamp={row.created_at} />
            </p>
          </li>
        ))}
      </ul>
      {page.next && (
        <HistoryLink
          query={{
            workspace,
            createdAt: page.next.createdAt,
            afterRunId: page.next.runId,
          }}
          onNavigate={onNavigate}
        >
          Older runs
        </HistoryLink>
      )}
    </section>
  );
}
