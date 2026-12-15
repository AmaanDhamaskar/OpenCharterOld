import { PageHeader } from "@opencharter/ui";
import { notFound } from "next/navigation";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import { lookupHolderAccess } from "./actions";
import { HolderAccessForm } from "./form";

export default async function HolderAccessPage() {
  const { membership } = await requireWorkspaceMembership();
  if (membership.role !== "admin") notFound();

  return (
    <>
      <PageHeader title="Holder access" />
      <HolderAccessForm lookup={lookupHolderAccess} />
    </>
  );
}
