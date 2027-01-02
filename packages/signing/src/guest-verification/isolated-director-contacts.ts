// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import { verifyConsentCommitment } from "../consent-commitment.ts";
import {
  openDirectorContact,
  sealDirectorContact,
  type DirectorContactContext,
} from "../director-contact.ts";
import { checkProtectedDirectorRoster } from "../director-roster-open.ts";
import type { GuestCredentialScope } from "../guest-credentials.ts";
import {
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { computeReviewCommitment } from "../review-commitment.ts";
import {
  sealSigningMetadata,
  type SigningMetadataContext,
} from "../signing-metadata.ts";
import { readIsolatedNoticeReview } from "./isolated-notice-review.ts";

type Scope = Extract<GuestCredentialScope, { attemptId: null }>;
type Delivery = Omit<SigningMetadataContext, "purpose" | "resourceId"> & {
  contactVersionId: string;
};
type Contact = Omit<DirectorContactContext, "keyVersion">;

export function isolatedDirectorContacts(companyId: string) {
  const directorKey = randomBytes(32);
  const deliveryKey = randomBytes(32);
  const mailboxes = [
    "First.Director@example.invalid",
    "Second.Director@example.invalid",
  ];

  function sealContact(contact: Contact, index: number) {
    requireFixture(contact.companyId === companyId && mailboxes[index]);
    return sealDirectorContact(
      directorKey,
      {
        companyId,
        personId: contact.personId,
        contactRecordId: contact.contactRecordId,
        contactRevisionId: contact.contactRevisionId,
        evidenceVersionId: contact.evidenceVersionId,
        keyVersion: 1,
      },
      mailboxes[index],
    );
  }

  function sealDelivery(delivery: Delivery, index: number) {
    const { companyId: tenant, envelopeId, reviewRevisionId, mode } = delivery;
    requireFixture(tenant === companyId && mailboxes[index]);
    return sealSigningMetadata(
      deliveryKey,
      {
        companyId,
        envelopeId,
        reviewRevisionId,
        mode,
        assignmentId: delivery.assignmentId,
        resourceId: delivery.contactVersionId,
        purpose: "delivery-contact",
      },
      { purpose: "delivery-contact", email: mailboxes[index] },
    );
  }

  async function checkRoster(
    db: FixtureSession,
    scope: Scope,
    expected: boolean,
    testProjections = false,
  ) {
    const { envelopeId, reviewRevisionId } = scope;
    requireFixture(scope.companyId === companyId);
    const { review, storedReview } = await readIsolatedNoticeReview(
      db,
      companyId,
      envelopeId,
      reviewRevisionId,
    );
    const { link } = review;
    requireFixture(
      link.kind === "governance-consent" &&
        verifyConsentCommitment(
          {
            ...link.requirements,
            sources: link.sources.map(
              ({ documentId, documentVersionId, sourceMode }) => ({
                documentId,
                documentVersionId,
                sourceMode,
              }),
            ),
          },
          link.approval.contentCommitment,
        ).success,
    );
    const { approval, requirements, sources } = link;
    const current: Array<{
      appointment: { person_id: string };
      contact: {
        personId: string;
        contactRevisionId: string;
        wrappedContact: unknown;
      };
      evidence: { evidenceVersionId: string };
    }> = [];
    for (const { personId, appointmentId } of requirements.requiredDirectors) {
      current.push(
        await db.row(`
          select jsonb_build_object(
            'appointment', jsonb_build_object('id', r.id, 'company_id', r.company_id,
              'person_id', r.person_id, 'kind', r.kind, 'starts_on', r.starts_on, 'ends_on', r.ends_on,
              'updated_at', to_char(r.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
            'contact', jsonb_build_object('companyId', c.company_id, 'personId', c.person_id,
              'contactRecordId', c.contact_record_id, 'contactRevisionId', c.id,
              'evidenceVersionId', c.evidence_version_id, 'keyVersion', c.key_version,
              'state', c.state, 'wrappedContact', c.wrapped_mailbox),
            'evidence', jsonb_build_object('companyId', v.company_id, 'evidenceVersionId', v.id, 'state', 'eligible'))
          from public.roles_held r
          cross join lateral (
            select * from opencharter_private.signing_director_contact_revisions c
            where (c.company_id, c.person_id) = (r.company_id, r.person_id)
            order by c.revision_number desc limit 1
          ) c
          join public.document_versions v on (v.company_id, v.id) = (c.company_id, c.evidence_version_id)
          where (r.company_id, r.person_id, r.id) = (${values(companyId, personId, appointmentId)});
        `),
      );
    }
    const liveSources = await db.row(`
      select jsonb_agg(jsonb_build_object('state', 'eligible', 'source', jsonb_build_object(
        'companyId', s.company_id, 'approvalRevisionId', s.revision_id, 'sourceMode', s.source_mode,
        'documentId', v.document_id, 'documentVersionId', v.id)) order by s.source_slot)
      from opencharter_private.governance_consent_sources s
      join public.document_versions v on (v.company_id, v.document_id, v.id) =
        (s.company_id, s.document_id, s.document_version_id)
      where (s.company_id, s.revision_id) = (${values(companyId, approval.approvalRevisionId)});
    `);
    const assignments = review.assignment.assignments.map(
      ({
        assignmentId,
        principalId,
        serialSlot,
        contactVersionId,
        wrappedDeliveryContact,
      }) => ({
        assignmentId,
        principalId,
        serialSlot,
        contactVersionId,
        wrappedDeliveryContact,
      }),
    );
    const live = {
      asOf: new Date().toISOString().slice(0, 10),
      approval,
      directors: current,
      sources: liveSources,
      delivery: { ...review.assignment.context, assignments },
    };
    const keys = {
      directorContact(context: DirectorContactContext) {
        if (context.companyId === companyId && context.keyVersion === 1)
          return directorKey;
      },
      deliveryContact(context: SigningMetadataContext) {
        if (
          context.companyId === companyId &&
          context.envelopeId === envelopeId &&
          context.reviewRevisionId === reviewRevisionId &&
          context.purpose === "delivery-contact" &&
          assignments.some(
            (assignment) =>
              assignment.assignmentId === context.assignmentId &&
              assignment.contactVersionId === context.resourceId,
          )
        ) {
          return deliveryKey;
        }
      },
    };
    function check(projection: unknown, shouldPass: boolean) {
      requireFixture(
        checkProtectedDirectorRoster(review, storedReview, projection, keys)
          .success === shouldPass,
      );
    }
    check(live, expected);
    requireFixture(
      assignments.some(
        ({ assignmentId }) => assignmentId === scope.assignmentId,
      ),
    );
    if (testProjections) {
      requireFixture(current.length === 2 && assignments.length === 2);
      check(
        {
          ...live,
          directors: [
            current[0],
            { ...current[1], appointment: current[0].appointment },
          ],
        },
        false,
      );
      check(
        {
          ...live,
          delivery: {
            ...live.delivery,
            assignments: [
              { ...assignments[0], principalId: assignments[1].principalId },
              assignments[1],
            ],
          },
        },
        false,
      );
      const crossed = assignments.map((assignment, index) => ({
        ...assignment,
        wrappedDeliveryContact: assignments[1 - index].wrappedDeliveryContact,
      }));
      check(
        { ...live, delivery: { ...live.delivery, assignments: crossed } },
        false,
      );

      // The crossed mailboxes can also carry authentic wrappers and an exact
      // independent T79 commitment. T117 must still compare the mailboxes.
      const crossedReview = {
        ...review,
        assignment: {
          ...review.assignment,
          assignments: review.assignment.assignments.map(
            (assignment, index) => ({
              ...assignment,
              wrappedDeliveryContact: sealDelivery(assignment, 1 - index),
            }),
          ),
        },
      };
      const crossedCommitment = computeReviewCommitment(crossedReview);
      requireFixture(crossedCommitment.success);
      const crossedStored = {
        ...storedReview,
        reviewCommitment: Buffer.from(crossedCommitment.commitment),
      };
      const crossedDelivery = assignments.map((assignment, index) => ({
        ...assignment,
        wrappedDeliveryContact:
          crossedReview.assignment.assignments[index].wrappedDeliveryContact,
      }));
      requireFixture(
        !checkProtectedDirectorRoster(
          crossedReview,
          crossedStored,
          {
            ...live,
            delivery: { ...live.delivery, assignments: crossedDelivery },
          },
          keys,
        ).success,
      );
    }

    return { review, storedReview, approval, sources };
  }

  async function contactReplacementStatement(db: FixtureSession, scope: Scope) {
    const { review, approval } = await checkRoster(db, scope, true);
    requireFixture(review.link.kind === "governance-consent");
    const index = review.link.binding.directors.findIndex(
      ({ assignmentId }) => assignmentId === scope.assignmentId,
    );
    const contact = review.link.contacts[index];
    requireFixture(contact);
    const contactRevisionId = randomUUID();
    const wrapper = sealContact({ ...contact, contactRevisionId }, index);
    // Reseal the same mailbox for a new authoritative contact revision.
    // An unchanged address cannot make the historical assignment current.
    const identity = values(
      companyId,
      contactRevisionId,
      2,
      contact.contactRevisionId,
      contact.personId,
      contact.contactRecordId,
      approval.author.userId,
      approval.author.membershipId,
    );
    const evidence = values(contact.evidenceVersionId, "active", 1, wrapper);
    return `insert into opencharter_private.signing_director_contact_revisions
      (company_id, id, revision_number, predecessor_id, person_id, contact_record_id,
        actor_id, actor_membership_id, actor_membership_updated_at, recorded_at,
        evidence_version_id, state, key_version, wrapped_mailbox)
      values (${identity}, ${values(approval.author.membershipUpdatedAt)}::timestamptz,
        clock_timestamp(), ${evidence}::jsonb);`;
  }

  async function replaceContact(db: FixtureSession, scope: Scope) {
    await db.tag(await contactReplacementStatement(db, scope), "INSERT 0 1");
    await checkRoster(db, scope, false);
  }

  async function completionContacts(db: FixtureSession, scope: Scope) {
    const { review } = await readIsolatedNoticeReview(
      db,
      companyId,
      scope.envelopeId,
      scope.reviewRevisionId,
    );
    const linked =
      review.link.kind === "governance-consent" ? review.link : null;
    if (linked) await checkRoster(db, scope, true);
    const opened = new Map<string, ReturnType<typeof openDirectorContact>>();
    for (const contact of linked?.contacts ?? []) {
      const {
        personId,
        contactRecordId,
        contactRevisionId,
        evidenceVersionId,
      } = contact;
      const wrapped = await db.row(`
        select wrapped_mailbox
        from opencharter_private.signing_director_contact_revisions
        where (company_id, person_id, contact_record_id, id, evidence_version_id, key_version) =
          (${values(companyId, personId, contactRecordId, contactRevisionId, evidenceVersionId)}, 1);
      `);
      opened.set(
        personId,
        openDirectorContact(
          directorKey,
          {
            companyId,
            personId,
            contactRecordId,
            contactRevisionId,
            evidenceVersionId,
            keyVersion: 1,
          },
          wrapped,
        ),
      );
    }
    const deliveryMailboxes = new Map(
      review.assignment.assignments.map(({ assignmentId, serialSlot }) => [
        assignmentId,
        mailboxes[(serialSlot ?? 0) - 1],
      ]),
    );
    return {
      deliveredEmail: (assignmentId: string) =>
        deliveryMailboxes.get(assignmentId),
      directorContact: ({ personId }: Contact) => opened.get(personId),
      metadataKey: (context: SigningMetadataContext) => {
        if (
          context.companyId === companyId &&
          context.envelopeId === scope.envelopeId &&
          context.reviewRevisionId === scope.reviewRevisionId &&
          context.purpose === "delivery-contact"
        ) {
          return deliveryKey;
        }
      },
    };
  }

  return {
    sealContact,
    sealDelivery,
    checkRoster,
    replaceContact,
    contactReplacementStatement,
    completionContacts,
    dispose() {
      directorKey.fill(0);
      deliveryKey.fill(0);
    },
  };
}

export type IsolatedDirectorContacts = ReturnType<
  typeof isolatedDirectorContacts
>;
