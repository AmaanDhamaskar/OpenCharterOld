"use server";

import { revalidatePath } from "next/cache";
import {
  saveDirectoryEntry,
  type DirectoryKind,
  type DirectoryTarget,
} from "../../../../lib/record/directory";

export async function saveEntry(
  companyId: string,
  kind: DirectoryKind,
  target: DirectoryTarget,
  form: FormData,
) {
  const result = await saveDirectoryEntry(companyId, kind, target, form);
  if (result.status === "saved") revalidatePath("/record/directory");
  return result;
}
