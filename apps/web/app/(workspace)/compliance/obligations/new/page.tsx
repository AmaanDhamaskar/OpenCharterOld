import { PageHeader } from "@opencharter/ui";
import { notFound } from "next/navigation";
import { getComplianceAccess } from "../../../../../lib/compliance/access";
import { getObligationOwnerChoices } from "../../../../../lib/compliance/operations";
import { ObligationUnavailable } from "../../_obligations/detail";
import { ObligationEditor } from "../../_obligations/editor";
import { handleReadError } from "../../_obligations/reads";
import { submitObligation } from "../../_obligations/writes";

export default async function NewObligationPage({
  searchParams,
}: PageProps<"/compliance/obligations/new">) {
  const access = await getComplianceAccess().catch(handleReadError);
  if (!access) return <ObligationUnavailable />;
  if (Object.keys(await searchParams).length) notFound();

  const displayed = { companyId: access.companyId };
  const owners =
    await getObligationOwnerChoices(displayed).catch(handleReadError);
  if (!owners) return <ObligationUnavailable />;

  async function save(form: FormData) {
    "use server";
    return submitObligation(displayed, form, "save");
  }

  return (
    <div className="grid min-w-0 gap-4">
      <PageHeader title="Add obligation" />
      <ObligationEditor owners={owners} saveAction={save} />
    </div>
  );
}
