import "server-only";

import { workspaceScopeSchema } from "@opencharter/core";
import { z } from "zod";
import { id, utcMicros } from "../../evidence/contracts.ts";

const task = z.enum([
  "equity_cap_table",
  "equity_simulation",
  "vault_read",
  "compliance_obligations",
  "compliance_close",
]);
const utcTimestamp = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .refine((value) => !value.startsWith("0000-"));
const timestamp = utcTimestamp.transform(utcMicros);

const scope = { companyId: id, workspace: workspaceScopeSchema };
const cursor = z.strictObject({
  createdAt: utcTimestamp.refine((value) => /\.\d{6}Z$/u.test(value)),
  runId: id,
});
export const maxPageSize = 50;

export const pageInput = z.strictObject({
  ...scope,
  limit: z.int().min(1).max(maxPageSize).default(25),
  after: cursor.optional(),
});

export const detailInput = z.strictObject({ ...scope, task, runId: id });

export const historyRow = z.strictObject({
  run_id: id,
  workspace_scope: workspaceScopeSchema,
  task,
  status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
  created_at: timestamp,
});
