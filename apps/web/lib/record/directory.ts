import "server-only";

import {
  organizationInputSchema,
  organizationSchema,
  personInputSchema,
  personSchema,
} from "@opencharter/core";
import { z } from "zod";
import { companyIdSchema } from "../auth/access-inputs";
import { getVerifiedSession } from "../auth/session";
import { getWorkspaceMembership } from "../workspace/membership";
import { getWorkspace } from "../workspace/routes";

const projection = "id, company_id, name, created_at, updated_at, created_by";
const utcPreference = "timezone=UTC";
const pageSize = 25;
const kinds = {
  person: {
    table: "people",
    rpc: "save_person",
    input: personInputSchema,
    row: personSchema,
  },
  organization: {
    table: "organizations",
    rpc: "save_organization",
    input: organizationInputSchema,
    row: organizationSchema,
  },
} as const;

const kindSchema = z.enum(["person", "organization"]);
const idSchema = personSchema.shape.id.transform((id) => id.toLowerCase());
export const directoryQuerySchema = z.object({
  kind: kindSchema.default("person"),
  after: idSchema.optional(),
  edit: idSchema.optional(),
});
const saveSchema = z.object({
  companyId: companyIdSchema,
  kind: kindSchema,
  target: z
    .strictObject({
      id: idSchema,
      updatedAt: personSchema.shape.updated_at,
    })
    .nullable(),
});

export type DirectoryKind = z.infer<typeof kindSchema>;
export type DirectoryTarget = z.input<typeof saveSchema.shape.target>;
export type DirectorySaveResult =
  | { status: "saved"; name: string }
  | { status: "invalid" | "duplicate" | "unavailable" | "stale" };

async function getDirectoryAccess() {
  const workspace = await getWorkspaceMembership();
  if (!workspace || !getWorkspace(workspace.view, "record")) return null;
  const session = await getVerifiedSession();
  return session
    ? { client: session.client, companyId: workspace.membership.company_id }
    : null;
}

type DirectoryAccess = NonNullable<
  Awaited<ReturnType<typeof getDirectoryAccess>>
>;

function selectEntries(access: DirectoryAccess, kind: DirectoryKind) {
  return access.client
    .from(kinds[kind].table)
    .select(projection)
    .eq("company_id", access.companyId)
    .setHeader("Prefer", utcPreference);
}

async function readEntry(
  access: DirectoryAccess,
  kind: DirectoryKind,
  id: string,
) {
  const { data, error } = await selectEntries(access, kind)
    .eq("id", id)
    .maybeSingle();
  if (error || data === null) return null;
  const parsed = kinds[kind].row.safeParse(data);
  if (
    !parsed.success ||
    parsed.data.company_id !== access.companyId ||
    parsed.data.id !== id
  )
    return null;
  return parsed.data;
}

export async function readDirectory(
  query: z.infer<typeof directoryQuerySchema>,
) {
  const access = await getDirectoryAccess();
  if (!access) return { status: "forbidden" } as const;

  const { kind, after, edit } = query;
  const pageQuery = selectEntries(access, kind)
    .order("id", { ascending: true })
    .limit(pageSize + 1);
  if (after) pageQuery.gt("id", after);
  const [page, entry] = await Promise.all([
    pageQuery,
    edit ? readEntry(access, kind, edit) : null,
  ]);
  const rows = z.array(kinds[kind].row).safeParse(page.data);
  if (
    page.error ||
    !rows.success ||
    rows.data.some((row) => row.company_id !== access.companyId)
  ) {
    return { status: "unavailable" } as const;
  }

  return {
    status: "ready",
    companyId: access.companyId,
    rows: rows.data.slice(0, pageSize),
    next: rows.data.length > pageSize ? rows.data[pageSize - 1]?.id : undefined,
    entry,
  } as const;
}

export async function saveDirectoryEntry(
  companyId: string,
  kind: DirectoryKind,
  target: DirectoryTarget,
  form: unknown,
): Promise<DirectorySaveResult> {
  const access = await getDirectoryAccess();
  if (!access || access.companyId !== companyId)
    return { status: "unavailable" };

  const request = saveSchema.safeParse({ companyId, kind, target });
  if (!request.success || !(form instanceof FormData))
    return { status: "invalid" };
  const definition = kinds[request.data.kind];
  const input = definition.input.safeParse({ name: form.get("name") });
  if (!input.success || form.getAll("name").length !== 1)
    return { status: "invalid" };

  const edit = request.data.target;
  const { data, error } = await access.client
    .rpc(definition.rpc, {
      p_company_id: access.companyId,
      p_name: input.data.name,
      ...(edit && { p_id: edit.id, p_expected_updated_at: edit.updatedAt }),
    })
    .setHeader("Prefer", utcPreference);
  if (error) {
    if (error.code === "23505") return { status: "duplicate" };
    if (error.code === "22023") return { status: "invalid" };
    if (
      error.code === "P0002" &&
      edit &&
      (await readEntry(access, kind, edit.id))
    ) {
      return { status: "stale" };
    }
    return { status: "unavailable" };
  }

  const saved = definition.row.safeParse(data);
  if (
    !saved.success ||
    saved.data.company_id !== access.companyId ||
    (edit && saved.data.id !== edit.id)
  ) {
    return { status: "unavailable" };
  }
  return { status: "saved", name: saved.data.name };
}
