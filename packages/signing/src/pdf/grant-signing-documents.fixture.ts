// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { generateCompanyKey } from "../company-keys.ts";
import { grantJournalFixture } from "../grant-recipient-journal-progress.fixture.ts";
import type { Kind } from "../review-grant-link.fixture.ts";
import {
  protectGrantDraft,
  reviewWithGrantOrigin,
} from "./grant-signing.fixture.ts";
import { grantSigningRoster } from "./grant-signing-roster.fixture.ts";
import { id } from "./signing-mark-preview.fixture.ts";
import { observe, standardSetFixture } from "./standard-signing-set.fixture.ts";
import type { stageGrantSigningSet } from "./standard-signing-set.ts";

type Options = Parameters<typeof stageGrantSigningSet>[1];
type Selection = Parameters<Options["open"]>[0];

export async function grantSigningDocuments(
  kind: Kind,
  wrongVersion = false,
  ocfIds?: Parameters<typeof reviewWithGrantOrigin>[2],
  sendAdministrator?: string,
  timing?: Readonly<{
    companyId: string;
    sendAtMs: number;
    expiresAt: string;
  }>,
) {
  const standard = await standardSetFixture({
    routing: kind === "posted-equity-grant" ? "parallel" : "serial",
    signSecondDocument: true,
    companyId: timing?.companyId,
    ...(timing && { expiresAt: timing.expiresAt }),
  });
  const { input, keyVersion } = standard.fixture;
  const { envelopeKey } = input;
  const { linked: review, origin } = reviewWithGrantOrigin(
    input.reviewInput,
    kind,
    ocfIds,
  );
  const linked = {
    ...review,
    assignment: {
      ...review.assignment,
      assignments: review.assignment.assignments.map((row) => ({ ...row })),
    },
  };
  const grantKey = generateCompanyKey();
  const deliveryKey = generateCompanyKey();
  if (timing) {
    for (const party of linked.link.coverage.authoritative.parties) {
      if (party.expiresAt !== null) party.expiresAt = timing.expiresAt;
    }
  }
  const roster = grantSigningRoster(linked, grantKey, deliveryKey);
  const journal = grantJournalFixture(
    linked,
    origin,
    timing?.sendAtMs ??
      (sendAdministrator ? Date.UTC(2027, 0, 1, 10) : undefined),
  );
  if (sendAdministrator) {
    journal.append("send_authorized", sendAdministrator, {
      principalKind: "member",
    });
  }
  const drafts = journal.assignmentIds.map((assignmentId) => {
    const { signature } = journal.sign(assignmentId);
    const submitted = input.submissions.find(
      ({ draft }) => draft.recipientId === assignmentId,
    );
    assert(submitted);
    return { signature, draft: submitted.draft };
  });
  const submitted = drafts.map(({ signature, draft }) =>
    protectGrantDraft(signature, draft, keyVersion, envelopeKey),
  );
  const index = drafts.findIndex(({ draft }) =>
    draft.entries.some(({ fieldId }) => fieldId === id(30)),
  );
  const signer = drafts[index];
  assert(signer);
  function replace(omitInstrument: boolean) {
    return submitted.map((row, rowIndex) =>
      rowIndex === index
        ? protectGrantDraft(
            signer.signature,
            {
              ...signer.draft,
              entries: signer.draft.entries.filter(
                ({ fieldId }) => !omitInstrument || fieldId !== id(30),
              ),
            },
            keyVersion,
            envelopeKey,
          )
        : row,
    );
  }
  const checkpoint = journal.checkpoint();
  const records = {
    reviewInput: linked,
    storedReview: journal.stored,
    checkpoint,
    rows: journal.rows,
    history: journal.history(),
    submissions: submitted,
    envelopeKey,
  };
  const selectedOrigin = structuredClone(origin);
  if (wrongVersion) {
    selectedOrigin.binding.sources.instrument.documentVersionId = id(99);
  }
  const attempt = Object.freeze({
    ...standard.attempt,
    selectedOrigin,
    history: structuredClone(records.history),
    journalHead: checkpoint.head,
    reviewCommitment: signer.signature.reviewCommitment,
  });
  const { owner, runtime, slots } = standard;
  const renditions = slots.map(({ documentSlot }) =>
    standard.fixture.loadPreviewSlot(documentSlot),
  );
  const open = async ({ signal, reopen }: Selection) => ({
    attempt,
    input: Object.freeze({
      ...structuredClone(records),
      signal,
      review: input.review,
      normalized: await reopen(
        {
          review: input.review,
          verifiedAssignment: {
            context: linked.assignment.context,
            grantReview: input.review,
          },
          expectedSlots: renditions.map(({ slot }) => slot),
          signal,
        },
        async ({ documentSlot }, openSlot) => {
          const { slot, frame, key } = renditions[documentSlot - 1];
          return openSlot(slot, frame, key);
        },
      ),
    }),
  });
  const render = async (request: Parameters<Options["render"]>[0]) =>
    observe(request, { signedConsent: true }).observation;
  const options: Options = {
    ...standard.options,
    attempt,
    current: () => ({ attempt, runtime }),
    open,
    render,
  };
  return {
    attempt,
    journal,
    open,
    options,
    owner,
    records,
    render,
    replace,
    roster,
    runtime,
    slots,
    standard,
    dispose() {
      grantKey.fill(0);
      deliveryKey.fill(0);
      envelopeKey.fill(0);
      owner.revoke();
      standard.fixture.cancellation.revoke();
    },
  };
}
