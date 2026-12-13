import "server-only";

import {
  membershipRoleSchema,
  roleViewSchema,
  workspaceScopesSchema,
} from "@opencharter/core";
import { z } from "zod";
import { getDefaultCompanyId, getVerifiedSession } from "../auth/session";
import { getWorkspace } from "../workspace/routes";
import { VaultError } from "../vault";

const messages = {
  invalid_request: "Check the company record fields and try again.",
  unauthenticated: "Sign in to access the company record.",
  forbidden: "Company record access is unavailable.",
  conflict:
    "The record is unavailable or has changed. Reload it before saving.",
  directory_reference_unavailable:
    "Choose an available company directory entry.",
  source_unavailable: "Choose an available Record document version.",
  unavailable: "The company record operation is unavailable.",
};

export class RecordOperationError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "RecordOperationError";
  }
}

export const recordId = z.guid().toLowerCase();
const membershipRow = z.strictObject({
  company_id: z.guid(),
  user_id: z.guid(),
  role: membershipRoleSchema,
  workspace_scopes: workspaceScopesSchema,
});
export const utcPreference = "timezone=UTC";

export function parseRecord<S extends z.ZodType>(
  schema: S,
  value: unknown,
  code: "invalid_request" | "unavailable" = "unavailable",
): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RecordOperationError(code);
  return parsed.data;
}

const sqlError = z.object({ code: z.string(), message: z.string() });

export function recordData(
  response: { data: unknown; error: unknown; status: number },
  write = false,
): unknown {
  if (!response.error && response.status === 200) return response.data;
  if (response.status === 401)
    throw new RecordOperationError("unauthenticated");

  const error = sqlError.safeParse(response.error);
  if (error.success) {
    const { code, message } = error.data;
    if (code === "42501") throw new RecordOperationError("forbidden");
    if (write && code === "22023")
      throw new RecordOperationError("invalid_request");
    if (write && code === "23503")
      throw new RecordOperationError("directory_reference_unavailable");
    if (write && code === "P0002") {
      if (
        message === "Company profile unavailable or changed" ||
        message === "Role appointment unavailable or changed"
      ) {
        throw new RecordOperationError("conflict");
      }
      if (message === "Record document version unavailable") {
        throw new RecordOperationError("source_unavailable");
      }
    }
  }
  throw new RecordOperationError(
    response.status === 403 ? "forbidden" : "unavailable",
  );
}

async function openRecordAccess(companyId: string) {
  const session = await getVerifiedSession();
  if (!session) throw new RecordOperationError("unauthenticated");
  if ((await getDefaultCompanyId()) !== companyId)
    throw new RecordOperationError("forbidden");

  const { client, user } = session;
  const userId = parseRecord(recordId, user.id);
  // A fresh signal opts these permission-sensitive reads out of request memoization.
  const signal = AbortSignal.timeout(10_000);
  const response = await client
    .from("memberships")
    .select("company_id,user_id,role,workspace_scopes")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .limit(2)
    .abortSignal(signal)
    .setHeader("Prefer", utcPreference);
  const [membership] = parseRecord(
    z.array(membershipRow).max(1),
    recordData(response),
  );
  if (!membership) throw new RecordOperationError("forbidden");
  if (membership.company_id !== companyId || membership.user_id !== userId)
    throw new RecordOperationError("unavailable");

  const view = parseRecord(roleViewSchema, {
    role: membership.role,
    workspace_scopes: membership.workspace_scopes,
  });
  if (!getWorkspace(view, "record"))
    throw new RecordOperationError("forbidden");
  return { client, companyId, userId, signal };
}

export type RecordAccess = Awaited<ReturnType<typeof openRecordAccess>>;

export async function withRecordAccess<T>(
  companyId: string,
  operation: (access: RecordAccess) => Promise<T>,
): Promise<T> {
  try {
    return await operation(await openRecordAccess(companyId));
  } catch (error) {
    if (error instanceof RecordOperationError) throw error;
    if (
      error instanceof VaultError &&
      (error.code === "unauthenticated" || error.code === "forbidden")
    ) {
      throw new RecordOperationError(error.code);
    }
    throw new RecordOperationError("unavailable");
  }
}
