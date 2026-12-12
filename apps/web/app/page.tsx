import { Button, EmptyState, PageHeader } from "@opencharter/ui";
import { redirect } from "next/navigation";
import { getWorkspaceMembership } from "../lib/workspace/membership";
import { signOut } from "./sign-in/actions";

export default async function Home() {
  if (await getWorkspaceMembership()) redirect("/inbox");

  return (
    <main className="mx-auto max-w-2xl p-6">
      <PageHeader title="OpenCharter" />
      <EmptyState
        title="No workspace access"
        description="Ask a company administrator for a workspace invitation."
        action={
          <form action={signOut}>
            <Button type="submit">Sign out</Button>
          </form>
        }
      />
    </main>
  );
}
