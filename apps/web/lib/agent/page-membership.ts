import "server-only";

import { roleViewSchema } from "@opencharter/core";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { supabaseConfig } from "../auth/config.ts";
import { readVerifiedWorkspaceSession } from "../auth/session.ts";
import { withAgentRunDeadline } from "./run/index.ts";
import { createAgentSupabaseTransport } from "./run/transport.ts";

export async function requireAgentPageMembership() {
  await connection();
  const session = await withAgentRunDeadline(
    new AbortController().signal,
    async ({ signal, check }) => {
      const config = supabaseConfig();
      if (!config) return null;

      const transport = createAgentSupabaseTransport(config.url);
      function checkBeforeFetch() {
        check();
        transport.checkBeforeFetch();
      }

      const current = await readVerifiedWorkspaceSession(
        signal,
        checkBeforeFetch,
        transport.requestFetch,
      );
      checkBeforeFetch();
      return current;
    },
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
