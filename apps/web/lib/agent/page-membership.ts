import "server-only";

import { roleViewSchema } from "@opencharter/core";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { supabaseConfig } from "../auth/config.ts";
import { readVerifiedWorkspaceSession } from "../auth/session.ts";
import {
  withAgentPageTransport,
  type FinancingQuestionMode,
} from "./workspace-entry.ts";

async function requirePageMembership(mode: FinancingQuestionMode) {
  await connection();
  const config = supabaseConfig();
  if (!config) redirect("/sign-in");

  const session = await withAgentPageTransport(
    config.url,
    new AbortController().signal,
    ({ signal, checkBeforeFetch, requestFetch }) =>
      readVerifiedWorkspaceSession(signal, checkBeforeFetch, requestFetch),
    mode,
  );
  if (!session) redirect("/sign-in");

  const { membership, user } = session;
  if (!membership) redirect("/");
  const view = roleViewSchema.safeParse({
    role: membership.role,
    workspace_scopes: membership.workspace_scopes,
  });
  if (!view.success) redirect("/");
  return { membership, user, view: view.data };
}

export function requireAgentPageMembership() {
  return requirePageMembership("agent");
}

export function requireFinancingQuestionMembership(
  mode: FinancingQuestionMode,
) {
  return requirePageMembership(mode);
}
