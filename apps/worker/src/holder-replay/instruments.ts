import { z } from "zod";
import { withHolderAuthority } from "./authority.ts";
import { holderBinding, holderSelection, id, rowLimit } from "./schema.ts";
import { createHolderReplayTransport, unavailable } from "./transport.ts";

const securityIdBytes = 64 * 1024;
// Allow worst-case JSON escaping and room for the exact IDs and UTC timestamp.
export const instrumentConfirmationBytes = 6 * securityIdBytes + 1024;
const reference = z.strictObject({
  issuance_row_id: id,
  security_id: z
    .string()
    .min(1)
    .refine((value) => Buffer.byteLength(value) <= securityIdBytes),
  document_id: id,
  document_version_id: id,
});
type InstrumentReference = z.infer<typeof reference>;

export const holderInstrumentConfirmation = holderSelection.extend({
  reference,
});

const receipt = holderBinding.extend({
  references: z.array(reference).max(rowLimit),
});

function validateReferences(references: InstrumentReference[]) {
  const issuances = new Set<string>();
  const securities = new Set<string>();
  const versions = new Map<string, string>();
  for (const ref of references) {
    const document = versions.get(ref.document_version_id);
    if (
      issuances.has(ref.issuance_row_id) ||
      securities.has(ref.security_id) ||
      (document !== undefined && document !== ref.document_id)
    ) {
      throw unavailable();
    }
    issuances.add(ref.issuance_row_id);
    securities.add(ref.security_id);
    versions.set(ref.document_version_id, ref.document_id);
  }
}

export function createSupabaseHolderInstruments(env: NodeJS.ProcessEnv) {
  const transport = createHolderReplayTransport(env);
  if (!transport) return null;

  return function readInstruments(
    input: unknown,
    accessToken: string,
    signal: AbortSignal,
    selected?: InstrumentReference,
  ) {
    return withHolderAuthority(
      transport,
      input,
      accessToken,
      async ({ identity, activeSession, recheckBinding }) => {
        const result = selected
          ? await transport.confirmInstrument(
              {
                ...identity,
                p_issuance_row_id: selected.issuance_row_id,
                p_security_id: selected.security_id,
                p_document_id: selected.document_id,
                p_document_version_id: selected.document_version_id,
              },
              activeSession,
              instrumentConfirmationBytes,
            )
          : await transport.listInstruments(identity, activeSession);
        const parsed = receipt.safeParse(result.value);
        if (!parsed.success) throw unavailable();

        const data = parsed.data;
        if (
          data.company_id !== identity.p_company_id ||
          data.recipient_id !== identity.p_recipient_id ||
          data.membership_id !== identity.p_membership_id ||
          data.membership_updated_at !== identity.p_membership_updated_at ||
          data.mapping_id !== identity.p_mapping_id ||
          data.stakeholder_id !== identity.p_stakeholder_id
        ) {
          throw unavailable();
        }
        validateReferences(data.references);
        if (selected) {
          const [confirmed] = data.references;
          if (
            data.references.length !== 1 ||
            confirmed.issuance_row_id !== selected.issuance_row_id ||
            confirmed.security_id !== selected.security_id ||
            confirmed.document_id !== selected.document_id ||
            confirmed.document_version_id !== selected.document_version_id
          ) {
            throw unavailable();
          }
        }

        await recheckBinding();
        return data;
      },
      signal,
    );
  };
}
