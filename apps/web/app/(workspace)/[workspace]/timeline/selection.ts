import "server-only";

import {
  withWorkspaceHistory,
  WorkspaceHistoryError,
} from "../../../../lib/history";
import {
  describeHistoryEvent,
  type HistoryValue,
} from "../../../../lib/history/presentation";
import { resolveWorkspaceHistorySources } from "../../../../lib/history/sources";
import { vaultIdSchema } from "../../../../lib/vault/browse-inputs";
import { vaultReviewPath } from "../../../../lib/vault/paths";
import type { DisplayValue } from "./details";
import type { SelectedEvent } from "./event-selection";

function displayValue(value: HistoryValue): DisplayValue {
  return value.kind === "date" || value.kind === "instant"
    ? value
    : { kind: "text", text: value.text };
}

export async function selectWorkspaceHistoryEvent(
  request: unknown,
  form: FormData,
): Promise<SelectedEvent | "unavailable"> {
  const values = form.getAll("eventId");
  const eventId = vaultIdSchema.safeParse(
    values.length === 1 ? values[0] : null,
  );
  if (!eventId.success) return "unavailable";

  try {
    return await withWorkspaceHistory<SelectedEvent | "unavailable">(
      request,
      async (history, userId) => {
        const { companyId, workspaceScope } = history;
        const selected = history.timeline.find(({ id }) => id === eventId.data);
        if (!selected) return "unavailable";

        const { title, recordId, occurredAt, actorId, accessLabel, changes } =
          describeHistoryEvent(selected);
        const links = await resolveWorkspaceHistorySources(history, {
          companyId,
          userId,
          workspaceScope,
          eventId: eventId.data,
        });
        const source = selected.payload.source;
        const sourceVersionId = source?.document_version_id ?? null;
        const normalizedVersionId =
          sourceVersionId && vaultIdSchema.parse(sourceVersionId);
        const sourceLinks = links.flatMap(({ versionId, href, citation }) => {
          const isSource = normalizedVersionId === versionId;
          if (selected.kind === "vault.document.term_decided") {
            if (!isSource || !source || !citation) return [];
            return [
              {
                href: vaultReviewPath(
                  workspaceScope,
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
              label: isSource
                ? "Open source version"
                : `Open version ${versionId}`,
            },
          ];
        });
        return {
          event: { title, recordId, occurredAt, actorId, accessLabel },
          changes: changes.map(({ label, before, after }) => ({
            label,
            before: displayValue(before),
            after: displayValue(after),
          })),
          sourceVersionId,
          sourceLinks,
          sourceAvailable: links.some(
            ({ versionId }) => normalizedVersionId === versionId,
          ),
        };
      },
    );
  } catch (error) {
    if (error instanceof WorkspaceHistoryError) return "unavailable";
    throw error;
  }
}
