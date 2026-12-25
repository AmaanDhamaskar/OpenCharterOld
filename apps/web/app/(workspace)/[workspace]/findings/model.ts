import type { RoleView } from "@opencharter/core";
import { z } from "zod";
import {
  dismissalInput,
  pageInput,
} from "../../../../lib/agent/findings/contracts.ts";
import type { listWorkspaceFindings } from "../../../../lib/agent/findings/index.ts";
import { getWorkspace } from "../../../../lib/workspace/routes.ts";

export const findingWorkspace = pageInput.shape.workspace;
export type FindingWorkspace = z.infer<typeof findingWorkspace>;
export type FindingPage = Awaited<ReturnType<typeof listWorkspaceFindings>>;
export type FindingRow = Extract<
  FindingPage,
  { status: "ok" }
>["findings"][number];

export function findingWorkspaces(view: RoleView) {
  if (view.role === "guest" || view.role === "advisor") return [];
  return findingWorkspace.options.filter((scope) => getWorkspace(view, scope));
}

export function mayDismissFinding(view: RoleView, scope: FindingWorkspace) {
  return (
    findingWorkspaces(view).includes(scope) &&
    (view.role === "admin" ||
      view.role === "member" ||
      (view.role === "finance" && scope === "compliance"))
  );
}

const reasonKeys = ["reviewed", "tracked"] as const;

export const dismissalReasons = {
  reviewed: "Reviewed the evidence",
  tracked: "Tracked elsewhere",
} satisfies Record<(typeof reasonKeys)[number], string>;

export const dismissalSelection = dismissalInput
  .pick({ findingId: true, version: true })
  .extend({ reason: z.enum(reasonKeys) });
