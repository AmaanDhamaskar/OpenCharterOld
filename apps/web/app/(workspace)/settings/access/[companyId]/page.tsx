import {
  getInvitationStatus,
  membershipRoleSchema,
  workspaceScopeSchema,
  type MembershipRole,
  type WorkspaceScope,
} from "@opencharter/core";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { companyIdSchema } from "../../../../../lib/auth/access-inputs";
import styles from "../../../../../lib/auth/auth.module.css";
import {
  getSessionMembership,
  getSessionUser,
} from "../../../../../lib/auth/session";
import { createSessionClient } from "../../../../../lib/auth/supabase";
import { AccessListHeading } from "./access-list-heading";
import {
  listInvitations,
  listMembers,
  stillCompanyAdmin,
} from "./access-listing";
import {
  accessHref,
  accessViewParams,
  parseAccessView,
  type AccessList,
  type AccessView,
  type Cursor,
} from "./access-view";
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

function ViewFields({ view }: { view: AccessView }) {
  return [...accessViewParams(view)].map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

function Pagination<Position>({
  list,
  page,
  href,
  reset,
}: {
  list: AccessList;
  page?: { previous?: Cursor<Position>; next?: Cursor<Position> };
  href: (cursor?: Cursor<Position>) => string;
  reset: boolean;
}) {
  if (!reset && !page?.previous && !page?.next) return null;
  return (
    <nav
      aria-label={`${list === "members" ? "Members" : "Invitations"} pagination`}
      className="mt-3 flex flex-wrap gap-x-5 gap-y-2"
    >
      {reset && (
        <Link
          className="inline-flex min-h-6 items-center"
          href={href()}
          prefetch={false}
        >
          First {list} page
        </Link>
      )}
      {page?.previous && (
        <Link
          className="inline-flex min-h-6 items-center"
          href={href(page.previous)}
          prefetch={false}
        >
          Previous {list} page
        </Link>
      )}
      {page?.next && (
        <Link
          className="inline-flex min-h-6 items-center"
          href={href(page.next)}
          prefetch={false}
        >
          Next {list} page
        </Link>
      )}
    </nav>
  );
}

export default async function AccessPage({
  params,
  searchParams,
}: PageProps<"/settings/access/[companyId]">) {
  const requested = companyIdSchema.safeParse((await params).companyId);
  if (!requested.success) notFound();
  const companyId = requested.data.toLowerCase();
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const company = await getSessionMembership(companyId);
  if (company?.role !== "admin") notFound();
  const client = await createSessionClient();
  if (!client) notFound();

  const search = await searchParams;
  const { members, invitations } = parseAccessView(search);
  const view = { members: members.data, invitations: invitations.data };
  const viewParams = accessViewParams(view);
  const [people, invites] = await Promise.allSettled([
    members.success ? listMembers(client, companyId, members.data) : undefined,
    invitations.success
      ? listInvitations(client, companyId, invitations.data)
      : undefined,
  ]);
  // Neither the visible roster page nor a cached membership is an authority check.
  if (!(await stillCompanyAdmin(client, companyId, user.id))) notFound();
  const membershipPage =
    people.status === "fulfilled" ? people.value : undefined;
  const invitationPage =
    invites.status === "fulfilled" ? invites.value : undefined;
  const { notice } = search;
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
          <ViewFields view={{ members: view.members }} />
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
        <AccessListHeading
          key={
            invitations.success
              ? (viewParams.get("invitations") ?? "first")
              : "invalid"
          }
          id="invitations-heading"
        >
          Invitations
        </AccessListHeading>
        {!invitations.success ? (
          <p role="alert">This invitation page link is invalid.</p>
        ) : !invitationPage ? (
          <p role="alert">
            Could not load invitations. Reload the page to try again.
          </p>
        ) : invitationPage.items.length === 0 ? (
          <p>
            {view.invitations
              ? "No invitations on this page."
              : "No invitations yet."}
          </p>
        ) : (
          <ul>
            {invitationPage.items.map((invite) => {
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
                      <ViewFields view={view} />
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
        <Pagination
          list="invitations"
          page={invitationPage}
          reset={
            !invitations.success ||
            (view.invitations !== undefined && !invitationPage?.items.length)
          }
          href={(cursor) =>
            `${accessHref(companyId, { ...view, invitations: cursor })}#invitations-heading`
          }
        />
      </section>
      <section aria-labelledby="members-heading">
        <AccessListHeading
          key={
            members.success ? (viewParams.get("members") ?? "first") : "invalid"
          }
          id="members-heading"
        >
          Members
        </AccessListHeading>
        {!members.success ? (
          <p role="alert">This member page link is invalid.</p>
        ) : !membershipPage ? (
          <p role="alert">
            Could not load members. Reload the page to try again.
          </p>
        ) : membershipPage.items.length === 0 ? (
          <p>No members on this page.</p>
        ) : (
          <ul>
            {membershipPage.items.map((member) => {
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
                      <ViewFields view={view} />
                      <AssignmentFields
                        role={member.role}
                        scopes={member.workspace_scopes}
                      />
                      <Approval>
                        Approve the selected access for {name}
                      </Approval>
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
                      <ViewFields view={view} />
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
        )}
        <Pagination
          list="members"
          page={membershipPage}
          reset={
            !members.success ||
            (view.members !== undefined && !membershipPage?.items.length)
          }
          href={(cursor) =>
            `${accessHref(companyId, { ...view, members: cursor })}#members-heading`
          }
        />
      </section>
    </section>
  );
}
