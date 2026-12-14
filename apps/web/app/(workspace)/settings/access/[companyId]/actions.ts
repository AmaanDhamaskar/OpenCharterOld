"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import {
  companyIdSchema,
  isAccessApproved,
  membershipTimestampSchema,
  parseInvitationForm,
  parseMembershipForm,
} from "../../../../../lib/auth/access-inputs";
import { invitationMailer } from "../../../../../lib/auth/invitation-mail";
import { createInvitationToken } from "../../../../../lib/auth/invitation-token";
import { getSessionMembership } from "../../../../../lib/auth/session";
import { createSessionClient } from "../../../../../lib/auth/supabase";
import { accessHref, parseAccessView, type AccessList } from "./access-view";

function accessResult(
  companyId: string,
  notice: string,
  form: FormData,
): never {
  function field(name: AccessList) {
    const values = form.getAll(name);
    return values.length > 1 ? values : values[0];
  }
  const { members, invitations } = parseAccessView({
    members: field("members"),
    invitations: field("invitations"),
  });
  redirect(
    accessHref(
      companyId,
      { members: members.data, invitations: invitations.data },
      notice,
    ),
  );
}

const changeTarget = z.object({
  id: z.guid(),
  updatedAt: membershipTimestampSchema,
});

async function accessRequest(companyId: string, form: FormData) {
  if (!companyIdSchema.safeParse(companyId).success) redirect("/");
  if (!isAccessApproved(form)) accessResult(companyId, "approve", form);
  const client = await createSessionClient();
  if (!client) accessResult(companyId, "failed", form);
  return client;
}

function permissionError(code: string): string {
  if (code === "23505") return "exists";
  if (code === "23514") return "last-admin";
  if (code === "P0002") return "stale";
  return "failed";
}

export async function issueInvitation(companyId: string, form: FormData) {
  const client = await accessRequest(companyId, form);
  const result = parseInvitationForm(form);
  if (!result.success) accessResult(companyId, "invalid", form);
  const company = await getSessionMembership(companyId);
  if (company?.role !== "admin") accessResult(companyId, "failed", form);
  const send = invitationMailer();
  if (!send) accessResult(companyId, "mail-config", form);

  const { token, hash } = createInvitationToken();
  const { email, role, workspace_scopes } = result.data;
  const { error } = await client.rpc("issue_membership_invitation", {
    p_company_id: companyId,
    p_email: email,
    p_role: role,
    p_workspace_scopes: workspace_scopes,
    p_token_hash: hash,
    p_approved: true,
  });
  if (error) accessResult(companyId, permissionError(error.code), form);

  try {
    await send(email, company.company_name, token);
  } catch {
    accessResult(companyId, "mail-failed", form);
  }
  accessResult(companyId, "sent", form);
}

export async function revokeInvitation(
  companyId: string,
  invitationId: string,
  form: FormData,
) {
  const client = await accessRequest(companyId, form);
  if (!z.guid().safeParse(invitationId).success)
    accessResult(companyId, "invalid", form);
  const { error } = await client.rpc("revoke_membership_invitation", {
    p_company_id: companyId,
    p_invitation_id: invitationId,
    p_approved: true,
  });
  accessResult(
    companyId,
    error ? permissionError(error.code) : "invitation-revoked",
    form,
  );
}

export async function updateMembership(
  companyId: string,
  id: string,
  updatedAt: string,
  form: FormData,
) {
  const client = await accessRequest(companyId, form);
  const target = changeTarget.safeParse({ id, updatedAt });
  const result = parseMembershipForm(form);
  if (!target.success || !result.success)
    accessResult(companyId, "invalid", form);
  const { error } = await client.rpc("change_membership_access", {
    p_company_id: companyId,
    p_membership_id: target.data.id,
    p_expected_updated_at: target.data.updatedAt,
    p_role: result.data.role,
    p_workspace_scopes: result.data.workspace_scopes,
    p_approved: true,
  });
  accessResult(
    companyId,
    error ? permissionError(error.code) : "updated",
    form,
  );
}

export async function revokeMembership(
  companyId: string,
  id: string,
  updatedAt: string,
  form: FormData,
) {
  const client = await accessRequest(companyId, form);
  const target = changeTarget.safeParse({ id, updatedAt });
  if (!target.success) accessResult(companyId, "invalid", form);
  const { error } = await client.rpc("revoke_membership_access", {
    p_company_id: companyId,
    p_membership_id: target.data.id,
    p_expected_updated_at: target.data.updatedAt,
    p_approved: true,
  });
  accessResult(
    companyId,
    error ? permissionError(error.code) : "membership-revoked",
    form,
  );
}
