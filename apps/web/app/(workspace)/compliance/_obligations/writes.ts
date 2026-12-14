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

import {
  fieldGuidance,
  validateObligationForm,
  type FieldErrors,
  type FormMode,
} from "./validation";

export type WriteResult =
  | { status: "saved"; id: string }
  | { status: "invalid_fields"; errors: FieldErrors }
  | {
      status: Exclude<
        ObligationError["code"],
        "owner_unavailable" | "evidence_unavailable"
      >;
    };

export async function submitObligation(
  target: ObligationCompanyTarget | ObligationTarget,
  form: FormData,
  mode: FormMode,
): Promise<WriteResult> {
  try {
    const submission = validateObligationForm(form, mode);
    if (submission.status === "invalid_fields") return submission;
    if (mode === "close" && !("obligationId" in target)) {
      return { status: "invalid_request" };
    }
    const row =
      mode === "close" && "obligationId" in target
        ? await closeObligation(target, submission.data)
        : await saveObligation(target, submission.data);
    revalidatePath(compliancePath);
    revalidatePath(obligationPath(row.id));
    return { status: "saved", id: row.id };
  } catch (error) {
    const status =
      error instanceof ObligationError ? error.code : "unavailable";
    if (status === "owner_unavailable") {
      return {
        status: "invalid_fields",
        errors: { owner_id: fieldGuidance.owner_id },
      };
    }
    if (status === "evidence_unavailable") {
      return {
        status: "invalid_fields",
        errors: { versionId: fieldGuidance.versionId },
      };
    }
    return { status };
  }
}
