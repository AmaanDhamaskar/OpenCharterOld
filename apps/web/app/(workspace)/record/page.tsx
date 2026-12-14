import type { ReactNode } from "react";
import { EmptyState, PageHeader } from "@opencharter/ui";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getComplianceAccess } from "../../../lib/compliance/access";
import {
  getCompanyProfile,
  RecordOperationError,
} from "../../../lib/record/operations";
import { vaultPath } from "../../../lib/vault/paths";
import { getWorkspaceMembership } from "../../../lib/workspace/membership";
import { getWorkspace } from "../../../lib/workspace/routes";
import { compliancePath } from "../compliance/_obligations/model";
import { ProfileForm } from "./_profile/form";
import {
  agentKinds,
  agentPath,
  editProfilePath,
  profilePath,
  profileQuery,
  type AgentKind,
} from "./_profile/inputs";
import {
  profileAgent,
  profileVersion,
  readAgentChoices,
  readProfileVersions,
  submitProfile,
} from "./_profile/server";
import { appointmentsPath } from "./appointments/inputs";
import { readDocumentChoices } from "./appointments/server";

const civilDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function handleReadError(error: unknown) {
  if (!(error instanceof RecordOperationError)) throw error;
  if (error.code === "unauthenticated") redirect("/sign-in");
  if (error.code === "forbidden") notFound();
  return undefined;
}

function ProfileUnavailable() {
  return (
    <>
      <PageHeader title="Company record" />
      <EmptyState
        title="Company profile unavailable"
        description="Reload the company record to try again."
      />
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1 px-4 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="font-semibold">{label}</dt>
      <dd className="min-w-0 wrap-anywhere text-text-secondary">{children}</dd>
    </div>
  );
}

function ReferenceLink({ href, label }: { href: string; label: ReactNode }) {
  return (
    <Link
      href={href}
      prefetch={false}
      className="text-accent underline underline-offset-2"
    >
      {label}
    </Link>
  );
}

export default async function CompanyRecordPage({
  searchParams,
}: PageProps<"/record">) {
  const workspace = await getWorkspaceMembership();
  if (!workspace || !getWorkspace(workspace.view, "record")) notFound();
  const query = profileQuery.safeParse(await searchParams);
  if (!query.success) notFound();
  const { company_id: companyId, company_name: companyName } =
    workspace.membership;
  const profile = await getCompanyProfile({ companyId }).catch(handleReadError);
  if (profile === undefined) return <ProfileUnavailable />;

  const references = await Promise.all([
    profileAgent(companyId, profile?.registered_agent),
    profileVersion(companyId, profile?.charter_document_version_id),
    profileVersion(companyId, profile?.bylaws_document_version_id),
  ]).catch(handleReadError);
  if (!references) return <ProfileUnavailable />;
  const [agent, charter, bylaws] = references;

  if (query.data.mode === "edit") {
    const displayed = profile;
    async function save(form: FormData) {
      "use server";
      const result = await submitProfile(companyId, displayed, form);
      if (result === "saved") revalidatePath(profilePath);
      return result;
    }

    async function loadAgents(kind: AgentKind, cursor?: string) {
      "use server";
      return readAgentChoices(companyId, kind, cursor).catch(() => null);
    }

    async function loadDocuments(cursor?: string) {
      "use server";
      return readDocumentChoices(companyId, cursor).catch(() => null);
    }

    async function loadVersions(documentId: string, cursor?: string) {
      "use server";
      return readProfileVersions(companyId, documentId, cursor).catch(
        () => null,
      );
    }

    return (
      <div className="grid min-w-0 gap-5">
        <PageHeader
          title={displayed ? "Edit company profile" : "Set up company profile"}
        />
        <ProfileForm
          key={companyId}
          initial={{
            jurisdiction: displayed?.jurisdiction ?? "",
            formationDate: displayed?.formation_date ?? "",
            agent,
            charter,
            bylaws,
          }}
          saveAction={save}
          loadAgents={loadAgents}
          loadDocuments={loadDocuments}
          loadVersions={loadVersions}
        />
      </div>
    );
  }

  const compliance = getWorkspace(workspace.view, "compliance")
    ? await getComplianceAccess().catch(() => null)
    : null;
  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader
        title="Company record"
        action={
          <Link
            href={editProfilePath}
            prefetch={false}
            className="oc-button"
            data-variant="primary"
          >
            {profile ? "Edit company profile" : "Set up company profile"}
          </Link>
        }
      />
      <nav aria-label="Record sections" className="flex flex-wrap gap-2">
        <Link href="/record/directory" prefetch={false} className="oc-button">
          Open directory
        </Link>
        <Link href={appointmentsPath()} prefetch={false} className="oc-button">
          Leadership history
        </Link>
        <Link href="/record/timeline" prefetch={false} className="oc-button">
          Open timeline
        </Link>
        <Link href={vaultPath("record")} prefetch={false} className="oc-button">
          Open vault
        </Link>
        {compliance?.companyId === companyId && (
          <Link href={compliancePath} prefetch={false} className="oc-button">
            Compliance obligations
          </Link>
        )}
      </nav>
      <section
        aria-labelledby="company-profile-title"
        className="grid min-w-0 gap-2"
      >
        <h2 id="company-profile-title" className="text-base font-semibold">
          Company profile
        </h2>
        <dl className="min-w-0 divide-y divide-outline-subtle rounded-card border border-outline-subtle">
          <Fact label="Company name">
            <bdi>{companyName}</bdi>
          </Fact>
          {profile && (
            <>
              <Fact label="Jurisdiction">{profile.jurisdiction}</Fact>
              <Fact label="Formation date">
                <time dateTime={profile.formation_date}>
                  {civilDate.format(new Date(profile.formation_date))}
                </time>
              </Fact>
              <Fact label="Registered agent">
                {agent.choice ? (
                  <>
                    <ReferenceLink
                      href={agentPath(agent.choice)}
                      label={<bdi>{agent.choice.label}</bdi>}
                    />
                    {" · "}
                    {agentKinds[agent.choice.kind]}
                  </>
                ) : agent.configured ? (
                  "Directory entry unavailable"
                ) : (
                  "Not set"
                )}
              </Fact>
              {[
                { label: "Charter", ...charter },
                { label: "Bylaws", ...bylaws },
              ].map(({ label, configured, choice }) => (
                <Fact key={label} label={label}>
                  {choice ? (
                    <ReferenceLink
                      href={choice.href}
                      label={<bdi>{choice.linkLabel}</bdi>}
                    />
                  ) : configured ? (
                    "Version unavailable"
                  ) : (
                    "No version selected"
                  )}
                </Fact>
              ))}
            </>
          )}
        </dl>
        {!profile && (
          <p className="text-text-secondary">
            The company profile has not been set up.
          </p>
        )}
      </section>
      <section aria-labelledby="authorized-shares-title" className="grid gap-1">
        <h2 id="authorized-shares-title" className="text-base font-semibold">
          Authorized shares by class
        </h2>
        <p className="text-text-secondary">
          Pending M2 equity records. Authorized share counts will come from Open
          Cap Format (OCF) stock classes.
        </p>
      </section>
    </div>
  );
}
