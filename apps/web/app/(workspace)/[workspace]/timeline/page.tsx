import { canViewPrivileged } from "@opencharter/core";
import { EmptyState, PageHeader, Timeline } from "@opencharter/ui";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "../../../../lib/auth/session";
import {
  readWorkspaceHistory,
  WorkspaceHistoryError,
} from "../../../../lib/history";
import {
  describeHistoryEvent,
  describeHistorySnapshot,
  type HistoryValue,
} from "../../../../lib/history/presentation";
import { resolveWorkspaceHistorySources } from "../../../../lib/history/sources";
import { vaultIdSchema } from "../../../../lib/vault/browse-inputs";
import { vaultReviewPath } from "../../../../lib/vault/paths";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import {
  getWorkspace,
  getWorkspaceScope,
  workspacePages,
} from "../../../../lib/workspace/routes";
import type { DisplayValue } from "./details";
import { EventSelection, type SelectedEvent } from "./event-selection";
import { historyQuery } from "./query";
import { HistorySnapshot } from "./snapshot";

function displayValue(value: HistoryValue): DisplayValue {
  return value.kind === "date" || value.kind === "instant"
    ? value
    : { kind: "text", text: value.text };
}

export default async function WorkspaceTimelinePage({
  params,
  searchParams,
}: PageProps<"/[workspace]/timeline">) {
  const { workspace: segment } = await params;
  const workspaceScope = getWorkspaceScope(segment);
  const { membership, view } = await requireWorkspaceMembership();
  if (!workspaceScope || !getWorkspace(view, workspaceScope)) notFound();

  const companyId = membership.company_id;
  const mayViewPrivileged =
    workspaceScope === "legal" && canViewPrivileged(view, workspaceScope);
  const rawQuery = await searchParams;
  const query = historyQuery(rawQuery, new Date().toISOString());
  if (query?.includePrivileged && !mayViewPrivileged) notFound();

  const request = query && {
    companyId,
    workspaceScope,
    cutoff: query.cutoff,
    includePrivileged: query.includePrivileged,
  };
  const history =
    request &&
    (await readWorkspaceHistory(request).catch((error: unknown) => {
      if (!(error instanceof WorkspaceHistoryError)) throw error;
      if (error.code === "unauthenticated") redirect("/sign-in");
      if (error.code === "forbidden") notFound();
      return null;
    }));
  const snapshot = history && describeHistorySnapshot(history);

  async function selectEvent(
    _previous: unknown,
    form: FormData,
  ): Promise<SelectedEvent | "unavailable"> {
    "use server";
    const values = form.getAll("eventId");
    const eventId = vaultIdSchema.safeParse(
      values.length === 1 ? values[0] : null,
    );
    if (!request || !eventId.success) return "unavailable";

    const user = await getSessionUser();
    if (!user) return "unavailable";
    const current = await readWorkspaceHistory(request).catch(
      (error: unknown) => {
        if (error instanceof WorkspaceHistoryError) return null;
        throw error;
      },
    );
    const selected = current?.timeline.find(({ id }) => id === eventId.data);
    if (!current || !selected) return "unavailable";

    const { title, occurredAt, actorId, accessLabel, changes } =
      describeHistoryEvent(selected);
    const links = await resolveWorkspaceHistorySources(current, {
      companyId: request.companyId,
      userId: user.id,
      workspaceScope: request.workspaceScope,
      eventId: eventId.data,
    });
    const source = selected.payload.source;
    const sourceLinks = links.flatMap(({ versionId, href, citation }) => {
      const isSource = source?.document_version_id === versionId;
      if (selected.kind === "vault.document.term_decided") {
        if (!isSource || !source || !citation) return [];
        return [
          {
            href: vaultReviewPath(
              request.workspaceScope,
              { documentId: source.document_id, versionId },
              citation.page,
              selected.payload.record_id,
            ),
            label: `Open decision source on page ${citation.page}`,
          },
        ];
      }
      return [
        {
          href,
          label: isSource ? "Open source version" : `Open version ${versionId}`,
        },
      ];
    });
    return {
      event: { title, occurredAt, actorId, accessLabel },
      changes: changes.map(({ label, before, after }) => ({
        label,
        before: displayValue(before),
        after: displayValue(after),
      })),
      sourceVersionId: source?.document_version_id ?? null,
      sourceLinks,
      sourceAvailable: links.some(
        ({ versionId }) => source?.document_version_id === versionId,
      ),
    };
  }

  const label = workspacePages[workspaceScope].label;
  const timelinePath = `/${workspaceScope}/timeline`;
  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title={`${label} timeline`}
        action={
          <Link
            href={`/${workspaceScope}`}
            prefetch={false}
            className="oc-button"
          >
            Back to {label.toLowerCase()}
          </Link>
        }
      />
      <form
        action={timelinePath}
        method="get"
        aria-label="History cutoff"
        className="grid min-w-0 gap-2"
      >
        <label htmlFor="cutoff" className="font-semibold">
          Cutoff (UTC)
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            key={query?.cutoffInput}
            id="cutoff"
            name="cutoff"
            className="oc-input w-full sm:max-w-80"
            defaultValue={
              query?.cutoffInput ??
              (typeof rawQuery.cutoff === "string"
                ? rawQuery.cutoff.slice(0, 32)
                : "")
            }
            required
            maxLength={32}
            spellCheck={false}
            autoComplete="off"
            aria-describedby="cutoff-hint"
            aria-invalid={!query || undefined}
          />
          <button type="submit" className="oc-button" data-variant="primary">
            Apply cutoff
          </button>
          <Link href={timelinePath} prefetch={false} className="oc-button">
            Reset to now
          </Link>
        </div>
        <p id="cutoff-hint" className="text-text-secondary">
          Enter YYYY-MM-DD for the end of that UTC day or an exact time such as
          2026-12-14T12:00:00Z.
        </p>
        {mayViewPrivileged && (
          <label className="flex w-fit items-center gap-2">
            <input
              key={String(query?.includePrivileged)}
              type="checkbox"
              name="privileged"
              value="1"
              defaultChecked={query?.includePrivileged}
            />
            Include privileged events
          </label>
        )}
      </form>
      {!query ? (
        <p role="alert" className="text-danger">
          Enter a valid date or UTC timestamp.
        </p>
      ) : !history || !snapshot ? (
        <EmptyState
          title="History unavailable"
          description="Try an earlier cutoff or reload the timeline."
        />
      ) : (
        <div className="grid min-w-0 items-start gap-8 xl:grid-cols-2">
          <HistorySnapshot snapshot={snapshot} />
          <section
            aria-labelledby="changes-title"
            className="grid min-w-0 gap-3"
          >
            <h2 id="changes-title" className="text-xl font-semibold">
              Changes through cutoff
            </h2>
            {history.timeline.length ? (
              <EventSelection
                key={`${snapshot.cutoff.iso}-${query.includePrivileged}`}
                select={selectEvent}
              >
                <Timeline
                  label="Recorded changes"
                  entries={history.timeline.map((entry) => {
                    const event = describeHistoryEvent(entry);
                    return {
                      id: event.eventId,
                      title: event.title,
                      date: event.occurredAt.iso,
                      dateLabel: event.occurredAt.text,
                      description: (
                        <div className="grid justify-items-start gap-2">
                          <p className="wrap-anywhere text-text-secondary">
                            By {event.actorId ?? "System"} · {event.accessLabel}
                          </p>
                          <button
                            type="submit"
                            name="eventId"
                            value={event.eventId}
                            className="oc-button"
                            aria-label={`View change for ${event.title}, ${event.occurredAt.text}`}
                          >
                            View change
                          </button>
                        </div>
                      ),
                    };
                  })}
                />
              </EventSelection>
            ) : (
              <p className="text-text-secondary">No changes at this cutoff.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
