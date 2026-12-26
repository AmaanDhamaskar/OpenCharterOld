import { isDeepStrictEqual } from "node:util";
import { deriveAgentRunGrant } from "@opencharter/core";
import { projectSweepGrant, type SweepOwner } from "./sweep-budget.ts";
import {
  ledgerByteLimit,
  pageSize,
  parseSweepPage,
  parseSweepReview,
  reviewMaterial,
  sweepPageLimitExceeded,
  type ComplianceSweepItem,
  type EquitySweepItem,
  type SweepFactCall,
} from "./sweep-facts-schema.ts";

type Item = ComplianceSweepItem | EquitySweepItem;
type Page = ReturnType<typeof parseSweepPage>;
type Exchange = (call: SweepFactCall, signal: AbortSignal) => Promise<unknown>;
type ReviewMaterial = Parameters<typeof parseSweepReview>[0];

function unavailable() {
  return new Error("AGENT_INVOCATION_UNAVAILABLE");
}

function freeze<T>(data: T): Readonly<T> {
  if (data && typeof data === "object" && !Object.isFrozen(data)) {
    for (const value of Object.values(data)) freeze(value);
    Object.freeze(data);
  }
  return data;
}

function matchesSelection(
  transaction: NonNullable<EquitySweepItem["transaction"]>,
  targets: Page["targets"],
) {
  if (targets === null) return transaction.selected;

  const instrumentTargeted = targets.some(
    (target) =>
      target.kind === "evidence_document" &&
      target.id === transaction.instrument?.document_id,
  );
  if (instrumentTargeted) return transaction.selected;
  if (!transaction.selected) return true;

  // T57 omits posting and consent IDs and redacts unavailable instruments.
  return targets.some(
    (target) =>
      target.kind === "equity_posting" ||
      (target.kind === "evidence_document" &&
        (transaction.consent_linked ||
          transaction.instrument_status === "unavailable")),
  );
}

function appendEquity(
  item: EquitySweepItem,
  items: EquitySweepItem[],
  page: Page,
  company: string,
) {
  const { row, transaction } = item;
  const previous = items.at(-1)?.row;
  const sameRevision =
    previous && row.ledger_revision === previous.ledger_revision;
  const expectedRevision = sameRevision
    ? previous.ledger_revision
    : String(BigInt(previous?.ledger_revision ?? "0") + 1n);
  if (
    row.company_id !== company ||
    row.ledger_revision !== expectedRevision ||
    row.position !== (sameRevision ? previous.position + 1 : 1) ||
    (sameRevision && row.source !== previous.source) ||
    (transaction && !matchesSelection(transaction, page.targets))
  ) {
    throw unavailable();
  }
  items.push(item);
}

export function createOwnedSweepReader({
  owner,
  privateValues,
  exchange,
  pinEnrollment,
  track,
  check,
}: {
  owner: SweepOwner;
  privateValues: readonly string[];
  exchange: Exchange;
  pinEnrollment(pin: string): void;
  track<T>(work: () => Promise<T>): Promise<T>;
  check(): void;
}) {
  function protectedRead<T>(work: () => Promise<T>) {
    return track(async () => {
      try {
        const value = await work();
        check();
        return value;
      } catch {
        throw unavailable();
      }
    });
  }

  return (signal: AbortSignal) =>
    protectedRead(async () => {
      async function readPage(
        offset: number,
        limit: number,
        revision: string | null,
        signal: AbortSignal,
      ) {
        for (;;) {
          const args = {
            p_offset: offset,
            p_limit: limit,
            p_expected_revision: revision,
          };
          const reply = await exchange(
            { operation: "readSweepFacts", args },
            signal,
          );
          if (reply !== sweepPageLimitExceeded) {
            return { page: parseSweepPage(reply, args, privateValues), limit };
          }
          if (limit === 1) throw unavailable();
          limit = Math.floor(limit / 2);
        }
      }

      const { page: first, limit: firstLimit } = await readPage(
        0,
        pageSize,
        null,
        signal,
      );
      const projection = projectSweepGrant(first.binding, owner, privateValues);
      if (!projection) throw unavailable();
      const grant = deriveAgentRunGrant(projection.authority, projection.run);
      if (!grant) throw unavailable();

      const { binding, revision, targets, ledger_revision } = first;
      const equity = binding.job_kind === "record_integrity_sweep";
      const company = binding.company_id;
      const targetedOccurrences = targets
        ?.filter((target) => target.kind === "obligation")
        .map((target) => target.id);
      const equityItems: EquitySweepItem[] = [];
      const complianceItems: ComplianceSweepItem[] = [];
      const rowIds = new Set<string>();
      const ocfIds = new Set<string>();
      const versionLinks = new Map<
        string,
        { documentId: string; count: number }
      >();
      let remainingBytes = ledgerByteLimit;

      function assertPinned(page: Page) {
        if (
          !isDeepStrictEqual(page.binding, binding) ||
          !isDeepStrictEqual(page.targets, targets) ||
          page.ledger_revision !== ledger_revision
        ) {
          throw unavailable();
        }
      }

      let page = first;
      let limit = firstLimit;
      for (;;) {
        assertPinned(page);
        for (const item of page.items) {
          const rowId = "row" in item ? item.row.id : item.obligationId;
          if (rowIds.has(rowId)) throw unavailable();
          rowIds.add(rowId);
          if ("row" in item) {
            const { row, transaction } = item;
            if (ocfIds.has(row.ocf_id)) throw unavailable();
            ocfIds.add(row.ocf_id);
            appendEquity(item, equityItems, page, company);
            const source = transaction?.instrument;
            if (source) {
              const previous = versionLinks.get(source.document_version_id);
              if (previous && previous.documentId !== source.document_id) {
                throw unavailable();
              }
              versionLinks.set(source.document_version_id, {
                documentId: source.document_id,
                count: (previous?.count ?? 0) + 1,
              });
            }
          } else {
            const previous = complianceItems.at(-1);
            if (
              item.companyId !== company ||
              (previous && previous.obligationId >= item.obligationId) ||
              (targetedOccurrences &&
                !targetedOccurrences.includes(item.obligationId))
            ) {
              throw unavailable();
            }
            complianceItems.push(item);
          }

          remainingBytes -= Buffer.byteLength(
            JSON.stringify("row" in item ? item.row : item),
          );
          if (remainingBytes < 0) throw unavailable();
        }

        if (page.next_offset === null) break;
        ({ page, limit } = await readPage(
          page.next_offset,
          limit,
          revision,
          signal,
        ));
      }

      if (
        ledger_revision !== null &&
        ledger_revision !== (equityItems.at(-1)?.row.ledger_revision ?? "0")
      ) {
        throw unavailable();
      }
      for (const { transaction } of equityItems) {
        if (transaction?.review_available) {
          const version = transaction.instrument?.document_version_id;
          if (!version || versionLinks.get(version)?.count !== 1) {
            throw unavailable();
          }
        }
      }
      if (
        targetedOccurrences &&
        targetedOccurrences.length !== complianceItems.length
      ) {
        throw unavailable();
      }
      const items = equity ? equityItems : complianceItems;

      async function confirmPage(
        offset: number,
        item: Item | undefined,
        signal: AbortSignal,
      ) {
        const { page: current } = await readPage(offset, 1, revision, signal);
        assertPinned(current);
        const expectedNext = offset + 1 < items.length ? offset + 1 : null;
        if (
          current.next_offset !== expectedNext ||
          !isDeepStrictEqual(current.items, item === undefined ? [] : [item])
        ) {
          throw unavailable();
        }
      }

      const confirmTail = (signal: AbortSignal) =>
        confirmPage(Math.max(0, items.length - 1), items.at(-1), signal);
      await confirmTail(signal);
      pinEnrollment(projection.pin);

      const snapshot = freeze({
        grant,
        revision,
        targets,
        ...(equity
          ? {
              workspace: "equity" as const,
              ledgerRevision: ledger_revision!,
              items: equityItems as readonly EquitySweepItem[],
            }
          : {
              workspace: "compliance" as const,
              items: complianceItems as readonly ComplianceSweepItem[],
            }),
      });

      return Object.freeze({
        snapshot,
        budgetBinding: freeze(binding),
        recheck: (signal: AbortSignal) =>
          protectedRead(() => confirmTail(signal)),
        readReview: (
          offset: number,
          material: ReviewMaterial,
          signal: AbortSignal,
        ) =>
          protectedRead(async () => {
            const selectedMaterial = reviewMaterial.parse(material);
            const item =
              Number.isSafeInteger(offset) && offset >= 0
                ? equityItems[offset]
                : undefined;
            const source = item?.transaction?.instrument;
            if (!item?.transaction?.review_available || !source) {
              throw unavailable();
            }
            await confirmPage(offset, item, signal);
            const reply = await exchange(
              {
                operation: "readSweepReview",
                args: {
                  p_offset: offset,
                  p_expected_revision: revision,
                  p_material: selectedMaterial,
                },
              },
              signal,
            );
            const receipt = parseSweepReview(
              selectedMaterial,
              reply,
              binding,
              source,
              privateValues,
            );
            await confirmTail(signal);
            return receipt;
          }),
      });
    });
}

export type OwnedSweepReader = ReturnType<typeof createOwnedSweepReader>;
