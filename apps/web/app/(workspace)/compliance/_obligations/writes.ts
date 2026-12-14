import "server-only";

import { revalidatePath } from "next/cache";
import { ObligationError } from "../../../../lib/compliance/access";
import {
  closeObligation,
  saveObligation,
  type ObligationCompanyTarget,
  type ObligationTarget,
} from "../../../../lib/compliance/operations";
import { compliancePath, obligationPath } from "./model";

export type WriteResult =
  { status: "saved"; id: string } | { status: ObligationError["code"] };

export async function submitObligation(
  target: ObligationCompanyTarget | ObligationTarget,
  form: FormData,
  mode: "save" | "close",
): Promise<WriteResult> {
  try {
    const row =
      mode === "close" && "obligationId" in target
        ? await closeObligation(target, {
            documentId: form.get("documentId"),
            versionId: form.get("versionId"),
          })
        : await saveObligation(target, {
            title: form.get("title"),
            kind: form.get("kind"),
            cadence: form.get("cadence") ?? null,
            due_on: form.get("due_on"),
            owner_id: form.get("owner_id"),
            rule_reference: form.get("rule_reference"),
            source_citation: form.get("source_citation"),
            last_reviewed_on: form.get("last_reviewed_on"),
          });
    revalidatePath(compliancePath);
    revalidatePath(obligationPath(row.id));
    return { status: "saved", id: row.id };
  } catch (error) {
    return {
      status: error instanceof ObligationError ? error.code : "unavailable",
    };
  }
}
