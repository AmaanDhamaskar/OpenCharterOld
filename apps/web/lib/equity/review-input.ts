import "server-only";

import { z } from "zod";

const uuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
export const reviewTimestamp = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{0,5}[1-9])?\+00:00$/u)
  .pipe(z.iso.datetime({ offset: true }))
  .refine((value) => !value.startsWith("0000-"));
const revision = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,18})$/u)
  .refine((value) => value.length < 19 || value <= "9223372036854775806");

export const reviewSelection = z.strictObject({
  company_id: uuid,
  actor_id: uuid,
});
const grant = z.strictObject({
  membership_id: uuid,
  membership_updated_at: reviewTimestamp,
});
const identity = reviewSelection.extend({
  ...grant.shape,
  expected_revision: revision,
});
const target = {
  intent: z.enum(["post_native", "import_ocf"]),
  request_id: uuid,
  review_sha256: digest,
};
const choice = z.enum(["approve", "reject"]);

export const reviewPageInput = reviewSelection
  .extend({
    expected_revision: revision,
    grant: grant.optional(),
    limit: z.int().min(1).max(50).default(25),
    before: z
      .strictObject({ proposed_at: reviewTimestamp, request_id: uuid })
      .optional(),
  })
  .refine(({ before, grant }) => !before || grant !== undefined);

export const reviewDetailInput = z
  .strictObject({
    identity,
    summary: z
      .strictObject({
        ...target,
        company_id: uuid,
        expected_revision: revision,
        submission_id: uuid,
        proposed_by: uuid,
        proposer_membership_id: uuid,
        proposer_membership_updated_at: reviewTimestamp,
        proposed_at: reviewTimestamp,
        source: z.enum(["native", "external"]),
        batch_size: z.int().min(1).max(4096),
        batch_sha256: digest,
      })
      .refine(({ intent, source }) =>
        intent === "post_native" ? source === "native" : source === "external",
      ),
  })
  .refine(
    ({ identity, summary }) =>
      identity.company_id === summary.company_id &&
      identity.expected_revision === summary.expected_revision,
  );

export const reviewDecisionInput = reviewDetailInput.safeExtend({
  decision: choice,
});

export const reviewRecoveryInput = identity.extend({
  ...target,
  decision: choice,
  decision_id: uuid.optional(),
});

export const reviewPostingInput = identity.extend({
  ...target,
  decision_id: uuid,
  batch_sha256: digest,
});

export type ReviewSelection = z.infer<typeof reviewSelection>;
export type ReviewGrant = z.infer<typeof grant>;

export const proposalStatusReceipt = z.strictObject({
  company_id: uuid,
  submission_id: uuid,
  request_id: uuid,
  intent: target.intent,
  expected_revision: revision,
  state: z.enum(["recorded", "stale", "rejected", "approved", "posted"]),
});

export const proposalStatusInput = reviewSelection.extend({
  ...grant.shape,
  submission_id: uuid,
  request_id: uuid.optional(),
  intent: target.intent.optional(),
  expected_revision: revision.optional(),
});
