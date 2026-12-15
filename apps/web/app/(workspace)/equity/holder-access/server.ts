import "server-only";

import { createHash } from "node:crypto";
import { membershipRoleSchema } from "@opencharter/core";
import { z } from "zod";
import { getEquityWorkerSession } from "../../../../lib/auth/session";
import {
  HolderMappingError,
  readHolderMapping,
} from "../../../../lib/equity/holder-mapping";
import { lookupInput } from "../../../../lib/equity/holder-mapping-input";
import { readBoundEquityLedger } from "../../../../lib/equity/ledger-read";

const recipientRow = z.strictObject({
  id: lookupInput.shape.actor_membership_id,
  user_id: lookupInput.shape.actor_id,
  email: z.string().max(320).nullable(),
  role: membershipRoleSchema,
  updated_at: lookupInput.shape.actor_membership_updated_at,
});
const membershipPageSize = 100;
const recipientRows = z.array(recipientRow).max(membershipPageSize);

export type Recipient = z.infer<typeof recipientRow>;
export type Stakeholder = { id: string; ocfId: string; name: string };
type LedgerSelection = Awaited<
  ReturnType<typeof readBoundEquityLedger>
>["selection"];
export type ReviewBinding = {
  ledger: LedgerSelection;
  sessionFingerprint: string;
  recipient: Recipient;
  revision: string;
};

const email = z.string().max(320).pipe(z.email());

export function formValue(form: FormData, key: string) {
  if (!(form instanceof FormData)) return undefined;
  const entries = form.getAll(key);
  return entries.length === 1 && typeof entries[0] === "string"
    ? entries[0].trim()
    : undefined;
}

export function parseRecipient(form: FormData) {
  const value = formValue(form, "recipient");
  const id = lookupInput.shape.actor_membership_id.safeParse(
    value?.toLowerCase(),
  );
  if (id.success) return { field: "id", value: id.data } as const;
  const address = email.safeParse(value);
  return address.success
    ? ({ field: "email", value: address.data.toLowerCase() } as const)
    : null;
}

export function parseStakeholder(form: FormData) {
  return lookupInput.shape.actor_membership_id.safeParse(
    formValue(form, "stakeholder"),
  );
}

export async function openHolderAccess(binding?: ReviewBinding) {
  const signal = AbortSignal.timeout(10_000);
  const check = () => signal.throwIfAborted();
  const session = await getEquityWorkerSession(signal, check);
  if (session.status !== "authorized")
    throw new HolderMappingError(session.status);
  const { verified, companyId, bearer, expiry } = session;
  const userId = verified.user.id;
  // Bind a review to the original verified credential without exposing the bearer.
  const sessionFingerprint = createHash("sha256").update(bearer).digest("hex");
  if (
    binding &&
    (binding.sessionFingerprint !== sessionFingerprint ||
      binding.ledger.companyId !== companyId ||
      binding.ledger.userId !== userId)
  )
    throw new HolderMappingError("changed");

  const { selection, snapshot } = await readBoundEquityLedger(
    binding
      ? { mode: "continuation", selection: binding.ledger }
      : { mode: "initial", companyId, userId },
    signal,
  );
  if (selection.role !== "admin") throw new HolderMappingError("forbidden");

  const actor = {
    company_id: companyId,
    actor_id: userId,
    actor_membership_id: selection.membershipId,
    actor_membership_updated_at: selection.membershipUpdatedAt,
  };

  function membershipQuery() {
    check();
    if (expiry <= Date.now()) throw new HolderMappingError("unauthenticated");
    return verified.client
      .rpc("list_company_membership_access", { p_company_id: companyId })
      .select("id,user_id,email,role,updated_at")
      .setHeader("Authorization", bearer)
      .setHeader("Prefer", "timezone=UTC");
  }

  async function findRecipient(field: "id" | "email", value: string) {
    if (field === "id") {
      const { data, error } = await membershipQuery().eq("id", value).limit(2);
      const rows = recipientRows.safeParse(data);
      if (error || !rows.success) throw new HolderMappingError("unavailable");
      const [row] = rows.data;
      return rows.data.length === 1 && row?.id === value ? row : null;
    }

    // Apply the email filter on the server so contact details stay out of query URLs.
    let cursor: string | undefined;
    let match: Recipient | null = null;
    for (;;) {
      const page = membershipQuery().order("id").limit(membershipPageSize);
      const { data, error } = await (cursor ? page.gt("id", cursor) : page);
      const rows = recipientRows.safeParse(data);
      if (error || !rows.success) throw new HolderMappingError("unavailable");
      // The Data API can cap nonempty pages below the requested size.
      if (rows.data.length === 0) return match;
      for (const row of rows.data) {
        if (cursor && row.id <= cursor)
          throw new HolderMappingError("unavailable");
        cursor = row.id;
        if (row.email?.toLowerCase() === value) {
          if (match) return null;
          match = row;
        }
      }
    }
  }

  async function readMapping(recipient: Recipient) {
    const result = await readHolderMapping(
      { ...actor, recipient_id: recipient.user_id },
      signal,
    );
    if (result.kind !== "admin") throw new HolderMappingError("forbidden");
    const { mapping, revision } = result;
    if (
      (binding && revision !== binding.revision) ||
      (mapping &&
        (mapping.recipient_membership_id !== recipient.id ||
          mapping.recipient_membership_updated_at !== recipient.updated_at))
    )
      throw new HolderMappingError("changed");
    return { mapping, revision };
  }

  return {
    selection,
    sessionFingerprint,
    signal,
    actor,
    findRecipient,
    readMapping,
    stakeholders: snapshot.objects.flatMap(
      ({ id, ocf_id, object_type, payload }) => {
        if (object_type !== "STAKEHOLDER") return [];
        const name = z
          .object({ legal_name: z.string().min(1) })
          .safeParse(payload.name);
        return [
          {
            id,
            ocfId: ocf_id,
            name: name.success ? name.data.legal_name : "Unnamed stakeholder",
          },
        ];
      },
    ),
  };
}

export async function reopenRecipient(binding: ReviewBinding) {
  const workspace = await openHolderAccess(binding);
  const before = binding.recipient;
  const recipient = await workspace.findRecipient("id", before.id);
  if (
    !recipient ||
    recipient.user_id !== before.user_id ||
    recipient.updated_at !== before.updated_at ||
    recipient.email !== before.email ||
    recipient.role !== before.role
  )
    throw new HolderMappingError("changed");
  return workspace;
}
