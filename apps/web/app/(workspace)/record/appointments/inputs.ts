import { civilDateSchema, roleHeldInputSchema } from "@opencharter/core";
import { z } from "zod";
import { vaultPath, type VaultFolder } from "../../../../lib/vault/paths";
import { folderLabels } from "../../_vault/vault-metadata";

const id = z.guid().toLowerCase();
const cursor = z
  .string()
  .length(47)
  .transform((value) => value.split("~"))
  .pipe(z.tuple([civilDateSchema, id]))
  .transform(([startsOn, id]) => ({ startsOn, id }));

const list = z.strictObject({ after: cursor.optional() });
export const appointmentsQuery = z.union([
  list,
  list.extend({ mode: z.literal("add") }),
  list.extend({ mode: z.enum(["edit", "end"]), id }),
]);

type Cursor = z.output<typeof cursor>;
export type Editor = { mode: "add" } | { mode: "edit" | "end"; id: string };

export function appointmentsPath(after?: Cursor | null, editor?: Editor) {
  const query = new URLSearchParams();
  if (after) query.set("after", `${after.startsOn}~${after.id}`);
  if (editor) {
    query.set("mode", editor.mode);
    if ("id" in editor) query.set("id", editor.id);
  }
  return query.size ? `/record/appointments?${query}` : "/record/appointments";
}

export function personPath(personId: string) {
  return `/record/directory?kind=person&edit=${id.parse(personId)}`;
}

export const appointmentKinds = { director: "Director", officer: "Officer" };
export type EditorMode = Editor["mode"];
export type AppointmentValue = z.output<typeof roleHeldInputSchema>;
export type Choice = { id: string; label: string };
export type EvidenceChoice = Choice & { href: string; linkLabel: string };
export type Choices<T extends Choice> = {
  items: T[];
  next: string | null;
};

export type SaveResult =
  | "saved"
  | "invalid"
  | "stale"
  | "denied"
  | "person"
  | "evidence"
  | "unavailable";

const evidence = z.union([z.literal("").transform(() => undefined), id]);
const formSchema = z.strictObject({
  person_id: id,
  kind: roleHeldInputSchema.shape.kind,
  title: z.string(),
  starts_on: civilDateSchema,
  ends_on: z.union([z.literal("").transform(() => null), civilDateSchema]),
  evidence,
});
const endSchema = z.strictObject({ ends_on: civilDateSchema, evidence });

export function parseAppointmentForm(
  form: FormData,
  ending?: AppointmentValue,
) {
  if (!(form instanceof FormData)) return null;
  const entries = [...form.entries()];
  const fields = Object.fromEntries(entries);
  if (Object.keys(fields).length !== entries.length) return null;

  const result = ending
    ? endSchema.safeParse(fields)
    : formSchema.safeParse(fields);
  if (!result.success) return null;
  const { evidence: versionId, ...values } = result.data;
  const appointment = roleHeldInputSchema.safeParse({ ...ending, ...values });
  return appointment.success
    ? { appointment: appointment.data, versionId }
    : null;
}

const evidenceDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function documentChoice(document: {
  id: string;
  title: string;
  folder: VaultFolder;
  created_at: string;
}): Choice {
  const { id, title, folder, created_at } = document;
  const added = evidenceDate.format(new Date(created_at));
  return {
    id,
    label: `${title} · ${folderLabels[folder]} · Added ${added} · Document ID ${id}`,
  };
}

export function versionChoice(
  document: Choice,
  versionId: string,
  versionNumber: number,
): EvidenceChoice {
  const label = `Version ${versionNumber}`;
  return {
    id: versionId,
    label,
    href: vaultPath("record", { documentId: document.id, versionId }),
    linkLabel: `${document.label} · ${label}`,
  };
}
