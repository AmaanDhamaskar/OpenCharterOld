import {
  companyProfileInputSchema,
  registeredAgentReferenceSchema,
  type CompanyProfileInput,
} from "@opencharter/core";
import { z } from "zod";
import type { Choice, EvidenceChoice } from "../appointments/inputs";

export const profilePath = "/record";
export const editProfilePath = "/record?mode=edit";
export const profileQuery = z.strictObject({
  mode: z.literal("edit").optional(),
});
export const agentKinds = { person: "Person", organization: "Organization" };
export type AgentKind = keyof typeof agentKinds;
export type AgentChoice = Choice & { kind: AgentKind };
export type VersionChoice = EvidenceChoice & { documentId: string };
export type Reference<T> = { configured: boolean; choice: T | null };
export type SaveResult =
  | "saved"
  | "evidence_pending"
  | "invalid"
  | "stale"
  | "denied"
  | "agent"
  | "source"
  | "unavailable";

export function agentPath({ kind, id }: AgentChoice) {
  const params = new URLSearchParams({ kind, edit: id });
  return `/record/directory?${params}`;
}

const keep = z.literal("keep");
const clear = z.literal("").transform(() => null);
const versionId = z.guid().toLowerCase();
const agent = z
  .string()
  .max(49)
  .transform((value) => value.split("~"))
  .pipe(z.tuple([registeredAgentReferenceSchema.shape.kind, versionId]))
  .transform(([kind, id]) => ({ kind, id }));
const fieldsSchema = z.strictObject({
  jurisdiction: companyProfileInputSchema.shape.jurisdiction,
  formation_date: companyProfileInputSchema.shape.formation_date,
  registered_agent: z.union([keep, clear, agent]),
  charter_document_version_id: z.union([keep, clear, versionId]),
  bylaws_document_version_id: z.union([keep, clear, versionId]),
  evidence: z.union([z.literal("").transform(() => undefined), versionId]),
});

export function parseProfileForm(
  form: FormData,
  displayed: CompanyProfileInput | null,
) {
  if (!(form instanceof FormData)) return null;
  const fields = Object.fromEntries(form);
  if (Object.keys(fields).length !== [...form.keys()].length) return null;
  const parsed = fieldsSchema.safeParse(fields);
  if (!parsed.success) return null;

  const { evidence, ...values } = parsed.data;
  const profile = companyProfileInputSchema.safeParse({
    ...values,
    registered_agent:
      values.registered_agent === "keep"
        ? (displayed?.registered_agent ?? null)
        : values.registered_agent,
    charter_document_version_id:
      values.charter_document_version_id === "keep"
        ? (displayed?.charter_document_version_id ?? null)
        : values.charter_document_version_id,
    bylaws_document_version_id:
      values.bylaws_document_version_id === "keep"
        ? (displayed?.bylaws_document_version_id ?? null)
        : values.bylaws_document_version_id,
  });
  return profile.success ? { profile: profile.data, evidence } : null;
}
