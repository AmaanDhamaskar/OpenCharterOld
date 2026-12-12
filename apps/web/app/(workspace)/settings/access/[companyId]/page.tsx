import {
  getInvitationStatus,
  invitationSchema,
  membershipRoleSchema,
  workspaceScopeSchema,
  workspaceScopesSchema,
  type MembershipRole,
  type WorkspaceScope,
} from "@opencharter/core";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import {
  companyIdSchema,
  membershipTimestampSchema,
} from "../../../../../lib/auth/access-inputs";
import styles from "../../../../../lib/auth/auth.module.css";
import {
  getSessionUser,
  listMyMemberships,
} from "../../../../../lib/auth/session";
import { createSessionClient } from "../../../../../lib/auth/supabase";
import {
  issueInvitation,
  revokeInvitation,
  revokeMembership,
  updateMembership,
} from "./actions";

const notices = {
  approve: "Confirm the access change before submitting.",
  invalid:
    "Check the email, role and workspaces. The selected workspaces must be available to that role.",
  exists:
    "This address already has a membership or a pending invitation for this company.",
  "last-admin": "The company must retain an admin. Assign another admin first.",
  stale:
    "Access changed since this page was loaded. Review the current access and try again.",
  "mail-config":
    "Invitation email is unavailable. Ask your instance administrator to check mail settings.",
  "mail-failed":
    "The invitation was created, but email delivery failed. Revoke it before sending a new invitation.",
  failed:
    "Could not change access. Confirm you still have company admin access and try again.",
  sent: "Invitation sent.",
  updated: "Membership access updated.",
  "invitation-revoked": "Invitation revoked.",
  "membership-revoked": "Membership access revoked.",
};
const roleNames: Record<MembershipRole, string> = {
  admin: "Admin",
  member: "Member",
  counsel: "Counsel",
  finance: "Finance",
  advisor: "Advisor",
};
const workspaceNames: Record<WorkspaceScope, string> = {
  record: "Record",
  equity: "Equity",
  legal: "Legal",
  compliance: "Compliance",
  governance: "Governance",
  fundraising: "Fundraising",
};
const membershipRow = z.object({
  id: z.guid(),
  user_id: z.guid(),
  email: z.string().nullable(),
  role: membershipRoleSchema,
  workspace_scopes: workspaceScopesSchema,
  updated_at: membershipTimestampSchema,
});
const date = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function AssignmentFields({
  role = "member",
  scopes = [],
}: {
  role?: MembershipRole;
  scopes?: WorkspaceScope[];
}) {
  return (
    <>
      <label className={styles.field}>
        Role
        <select name="role" defaultValue={role}>
          {membershipRoleSchema.options.map((option) => (
            <option key={option} value={option}>
              {roleNames[option]}
            </option>
          ))}
        </select>
      </label>
      <p className={styles.note}>Admins have access to all workspaces.</p>
      <fieldset className={styles.scopes}>
        <legend>Workspace access</legend>
        {workspaceScopeSchema.options.map((scope) => (
          <label className={styles.check} key={scope}>
            <input
              name="workspace_scopes"
              type="checkbox"
              value={scope}
              defaultChecked={scopes.includes(scope)}
            />
            {workspaceNames[scope]}
          </label>
        ))}
      </fieldset>
    </>
  );
}

function Approval({ children }: { children: ReactNode }) {
  return (
    <label className={styles.check}>
      <input name="approved" type="checkbox" value="yes" required />
      {children}
    </label>
  );
}

export default async function AccessPage({
  params,
  searchParams,
}: PageProps<"/settings/access/[companyId]">) {
  const { companyId } = await params;
  if (!companyIdSchema.safeParse(companyId).success) notFound();
  if (!(await getSessionUser())) redirect("/sign-in");
  const company = (await listMyMemberships()).find(
    (entry) => entry.company_id === companyId && entry.role === "admin",
  );
  if (!company) notFound();
  const client = await createSessionClient();
  if (!client) notFound();

  const [people, invites] = await Promise.all([
    client.rpc("list_company_membership_access", { p_company_id: companyId }),
    client
      .from("invitations")
      .select(
        "id, company_id, email, role, workspace_scopes, created_at, updated_at, created_by, expires_at, accepted_at, revoked_at",
      )
      .eq("company_id", companyId)
      .order("created_at", { ascending: false }),
  ]);
  if (people.error || invites.error)
    throw new Error("Could not load company access");
  const memberships = z.array(membershipRow).parse(people.data);
  const invitations = z.array(invitationSchema).parse(invites.data);
  const { notice } = await searchParams;
  const message =
    typeof notice === "string" && Object.hasOwn(notices, notice)
      ? notices[notice as keyof typeof notices]
      : null;
  const now = new Date();

  return (
    <section className={styles.access} aria-labelledby="access-heading">
      <div>
        <h1 id="access-heading">Company access</h1>
        <p>{company.company_name}</p>
        {message && <p role="status">{message}</p>}
      </div>
      <section aria-labelledby="invite-heading">
        <h2 id="invite-heading">Invite someone</h2>
        <form
          action={issueInvitation.bind(null, companyId)}
          aria-label="Send a company invitation"
        >
          <label className={styles.field}>
            Invitee email address
            <input type="email" name="email" maxLength={254} required />
          </label>
          <AssignmentFields />
          <Approval>
            Approve sending this invitation with the selected access
          </Approval>
          <button className={styles.primary} type="submit">
            Send invitation
          </button>
        </form>
      </section>
      <section aria-labelledby="invitations-heading">
        <h2 id="invitations-heading">Invitations</h2>
        {invitations.length === 0 ? (
          <p>No invitations yet.</p>
        ) : (
          <ul>
            {invitations.map((invite) => {
              const status = getInvitationStatus(invite, now);
              return (
                <li key={invite.id}>
                  <strong>{invite.email}</strong>
                  <div>
                    {invite.role === "guest" ? "Guest" : roleNames[invite.role]}{" "}
                    · {status} · Expires{" "}
                    {date.format(new Date(invite.expires_at))}
                  </div>
                  {status === "pending" && (
                    <form
                      action={revokeInvitation.bind(null, companyId, invite.id)}
                    >
                      <Approval>
                        Approve revoking the invitation for {invite.email}
                      </Approval>
                      <button type="submit">Revoke invitation</button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section aria-labelledby="members-heading">
        <h2 id="members-heading">Members</h2>
        <ul>
          {memberships.map((member) => {
            const name = member.email ?? member.user_id;
            return (
              <li key={member.id}>
                <strong>{name}</strong>
                <div>
                  {roleNames[member.role]} ·{" "}
                  {member.role === "admin"
                    ? "All workspaces"
                    : member.workspace_scopes
                        .map((scope) => workspaceNames[scope])
                        .join(", ") || "No workspaces"}
                </div>
                <details>
                  <summary>Manage access for {name}</summary>
                  <form
                    action={updateMembership.bind(
                      null,
                      companyId,
                      member.id,
                      member.updated_at,
                    )}
                  >
                    <AssignmentFields
                      role={member.role}
                      scopes={member.workspace_scopes}
                    />
                    <Approval>Approve the selected access for {name}</Approval>
                    <button type="submit">Update access</button>
                  </form>
                  <form
                    action={revokeMembership.bind(
                      null,
                      companyId,
                      member.id,
                      member.updated_at,
                    )}
                  >
                    <Approval>
                      Approve removing company access for {name}
                    </Approval>
                    <button type="submit">Revoke access</button>
                  </form>
                </details>
              </li>
            );
          })}
        </ul>
      </section>
    </section>
  );
}
