// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  fixtureSqlState,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { fixture } from "../review-commitment.fixture.ts";
import {
  computeReviewCommitment,
  verifyReviewCommitment,
} from "../review-commitment.ts";
import type { IsolatedDirectorContacts } from "./isolated-director-contacts.ts";
import type { SignatureDrawing } from "./isolated-standard-signature-preview.ts";

type ReviewLink = SignatureDrawing["input"]["reviewInput"]["link"];
type GovernanceLink = Extract<ReviewLink, { kind: "governance-consent" }>;
type ReviewInput = Omit<ReturnType<typeof fixture>, "link"> & {
  link: ReviewLink;
};
type Context = ReviewInput["assignment"]["context"];
type Field = ReviewInput["assignment"]["fields"][number];
type Grant = ReviewInput["assignment"]["grants"][number];
type Document = ReviewInput["assignment"]["documents"][number];
type Assignment = ReviewInput["assignment"]["assignments"][number];

// These adapters are used only by the disposable T199 runner. They preserve
// each stored row's own tenant and revision coordinates for T79 to check.
function column(key: string) {
  return key.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase());
}

function bytea(bytes: Uint8Array) {
  return "\\x" + Buffer.from(bytes).toString("hex");
}

function bytes(value: string) {
  return Buffer.from(value.slice(2), "hex");
}

async function insert(db: FixtureSession, table: string, rows: object[]) {
  if (rows.length === 0) return;
  const columns = Object.keys(rows[0]).map(column).join(", ");
  const relation = "opencharter_private." + table;
  const records = rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [column(key), value]),
    ),
  );
  try {
    const inserted = await db.row<number>(`
      with inserted as (
        insert into ${relation} (${columns})
        select ${columns} from jsonb_populate_recordset(null::${relation}, ${values(records)}::jsonb)
        returning 1
      )
      select count(*) from inserted;
    `);
    requireFixture(inserted === rows.length);
  } catch (error) {
    const state = fixtureSqlState(error);
    process.stderr.write(
      `Signing review seed ${table} failed${state ? " SQLSTATE " + state : ""}.\n`,
    );
    throw error;
  }
}

async function insertArtifact(
  db: FixtureSession,
  metadata: object,
  frame: Uint8Array,
) {
  const table = "opencharter_private.signing_reviewed_pdfs";
  const record = Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => [column(key), value]),
  );
  const columns = Object.keys(record).join(", ");
  const encoded = Buffer.from(frame).toString("hex");
  await db.tag("set local oc_fixture.review_frame = '';", "SET");
  // Keep each synthetic frame fragment inside the fixture pipe limit.
  for (let start = 0; start < encoded.length; start += 3000) {
    await db.row<number>(`
      select length(set_config('oc_fixture.review_frame',
        current_setting('oc_fixture.review_frame') || '${encoded.slice(start, start + 3000)}', true));
    `);
  }
  await db.tag(
    `insert into ${table} (${columns}, frame)
      select ${columns}, decode(current_setting('oc_fixture.review_frame'), 'hex')
      from jsonb_populate_record(null::${table}, ${values(record)}::jsonb);`,
    "INSERT 0 1",
  );
}

function plan(
  context: Context,
  assignments: Assignment[],
  documents: Document[],
  grants: Grant[],
  fields: Field[],
): ReviewInput["assignment"]["review"] {
  return {
    mode: context.mode,
    plan: {
      purpose: context.purpose,
      routing:
        assignments[0].routing === "serial"
          ? {
              kind: "serial",
              recipientIds: [...assignments]
                .sort((left, right) => left.serialSlot! - right.serialSlot!)
                .map(({ assignmentId }) => assignmentId),
            }
          : { kind: "parallel" },
      recipients: assignments.map(({ assignmentId: id, role }) => ({
        id,
        role,
      })),
      documents: documents.map(({ documentId: id, pageCount }) => ({
        id,
        pageCount,
      })),
      fields: fields.map((field) => ({
        id: field.fieldId,
        kind: field.kind,
        recipientId: field.assignmentId,
        documentId: field.documentId,
        page: field.pageNumber,
        rect: {
          x: field.x,
          y: field.y,
          width: field.width,
          height: field.height,
        },
      })),
    },
    reviewedDocuments: documents.map(({ documentId, documentVersionId }) => ({
      documentId,
      documentVersionId,
      privileged: false,
    })),
    grants: grants.map(
      ({ assignmentId, documentId, documentVersionId, access }) => ({
        recipientId: assignmentId,
        documentId,
        documentVersionId,
        access,
      }),
    ),
  };
}

function readRows<T extends object>(
  db: FixtureSession,
  table: string,
  keys: readonly string[],
  where: string,
  order?: string,
) {
  const fields = keys.map((key) => `${column(key)} as "${key}"`).join(", ");
  return db.row<T[]>(`
    select coalesce(jsonb_agg(to_jsonb(rows)), '[]'::jsonb)
    from (select ${fields} from opencharter_private.${table}
      where ${where} ${order ? "order by " + order : ""}) as rows;
  `);
}

const identity = [
  "companyId",
  "envelopeId",
  "reviewRevisionId",
  "reviewRevisionNumber",
  "mode",
] as const;
const scope = [...identity, "purpose"] as const;
const permissions = ["preview-only", "preview-and-download"] as const;

async function readGovernanceLink(db: FixtureSession, context: Context) {
  const { companyId, envelopeId, reviewRevisionId } = context;
  const stored = await db.row<
    Omit<GovernanceLink, "kind" | "approval"> & {
      approval: Omit<GovernanceLink["approval"], "contentCommitment"> & {
        contentCommitment: string;
      };
    }
  >(`
    select jsonb_build_object(
      'binding', jsonb_build_object(
        'companyId', l.company_id, 'envelopeId', l.envelope_id,
        'reviewRevisionId', l.review_revision_id, 'reviewRevisionNumber', l.review_revision_number,
        'approvalId', l.approval_id, 'subjectId', l.subject_id,
        'approvalRevisionId', l.approval_revision_id, 'approvalRevisionNumber', l.approval_revision_number,
        'mode', l.mode, 'purpose', l.purpose,
        'reviewer', jsonb_build_object('userId', l.reviewer_id, 'membershipId', l.reviewer_membership_id,
          'membershipUpdatedAt', to_char(l.reviewer_membership_updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
        'directors', jsonb_build_array(
          jsonb_build_object('personId', l.first_person_id, 'contactRecordId', l.first_contact_record_id,
            'contactRevisionId', l.first_contact_revision_id, 'evidenceVersionId', l.first_evidence_version_id,
            'assignmentId', l.first_assignment_id, 'deliveryContactVersionId', l.first_delivery_contact_version_id),
          jsonb_build_object('personId', l.second_person_id, 'contactRecordId', l.second_contact_record_id,
            'contactRevisionId', l.second_contact_revision_id, 'evidenceVersionId', l.second_evidence_version_id,
            'assignmentId', l.second_assignment_id, 'deliveryContactVersionId', l.second_delivery_contact_version_id))),
      'approval', jsonb_build_object(
        'companyId', a.company_id, 'approvalId', a.approval_id, 'subjectId', a.subject_id,
        'approvalRevisionId', a.id, 'approvalRevisionNumber', a.revision_number,
        'state', a.state, 'contentCommitment', encode(a.content_commitment, 'hex'),
        'author', jsonb_build_object('userId', a.actor_id, 'membershipId', a.actor_membership_id,
          'membershipUpdatedAt', to_char(a.actor_membership_updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))),
      'requirements', jsonb_build_object(
        'companyId', d.company_id, 'approvalId', d.approval_id, 'subjectId', d.subject_id,
        'approvalRevisionId', d.revision_id, 'approvalRevisionNumber', d.revision_number,
        'sourceMode', d.source_mode, 'sourceCount', d.source_count,
        'requiredDirectors', jsonb_build_array(
          jsonb_build_object('personId', d.first_person_id, 'appointmentId', d.first_appointment_id,
            'appointmentUpdatedAt', to_char(d.first_appointment_updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
          jsonb_build_object('personId', d.second_person_id, 'appointmentId', d.second_appointment_id,
            'appointmentUpdatedAt', to_char(d.second_appointment_updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))),
      'sources', (
        select jsonb_agg(jsonb_build_object(
          'companyId', s.company_id, 'approvalRevisionId', s.revision_id,
          'documentId', s.document_id, 'documentVersionId', s.document_version_id,
          'sourceMode', s.source_mode) order by s.source_slot)
        from opencharter_private.governance_consent_sources as s
        where (s.company_id, s.revision_id) = (l.company_id, l.approval_revision_id)),
      'contacts', (
        select jsonb_agg(jsonb_build_object(
          'companyId', c.company_id, 'personId', c.person_id, 'contactRecordId', c.contact_record_id,
          'contactRevisionId', c.id, 'evidenceVersionId', c.evidence_version_id, 'state', c.state)
          order by (c.id = l.second_contact_revision_id))
        from opencharter_private.signing_director_contact_revisions as c
        where c.company_id = l.company_id and c.id in (l.first_contact_revision_id, l.second_contact_revision_id)))
    from opencharter_private.governance_consent_review_links as l
    join opencharter_private.governance_consent_approval_revisions as a
      on (a.company_id, a.id) = (l.company_id, l.approval_revision_id)
    join opencharter_private.governance_consent_requirements as d
      on (d.company_id, d.revision_id) = (a.company_id, a.id)
    where (l.company_id, l.envelope_id, l.review_revision_id) =
      (${values(companyId, envelopeId, reviewRevisionId)}) and l.mode = 'standard';
  `);
  return {
    ...stored,
    kind: "governance-consent" as const,
    approval: {
      ...stored.approval,
      contentCommitment: Buffer.from(stored.approval.contentCommitment, "hex"),
    },
  };
}

export async function readIsolatedNoticeReview(
  db: FixtureSession,
  companyId: string,
  envelopeId: string,
  reviewRevisionId: string,
) {
  const { review, storedReview } = await readIsolatedNoticeProjection(
    db,
    companyId,
    envelopeId,
    reviewRevisionId,
    true,
  );
  requireFixture(verifyReviewCommitment(review, storedReview).success);
  return { review, storedReview };
}

export async function readIsolatedNoticeProjection(
  db: FixtureSession,
  companyId: string,
  envelopeId: string,
  reviewRevisionId: string,
  includeFrames: boolean,
) {
  const target = `(company_id, envelope_id, review_revision_id) =
    (${values(companyId, envelopeId, reviewRevisionId)})`;
  const base = await db.row<{
    envelope: ReviewInput["envelope"];
    review: ReviewInput["review"];
    commitment: string;
    terms: ReviewInput["terms"];
    retentionPolicy: ReviewInput["retentionPolicy"];
    routing: string;
  }>(`
    select jsonb_build_object(
      'envelope', jsonb_build_object('companyId', e.company_id, 'envelopeId', e.id,
        'purpose', e.purpose, 'mode', e.mode, 'keyVersion', e.key_version,
        'wrappedEnvelopeKey', e.wrapped_envelope_key),
      'review', jsonb_build_object('companyId', r.company_id, 'envelopeId', r.envelope_id,
        'reviewRevisionId', r.id, 'reviewRevisionNumber', r.revision_number, 'mode', r.mode,
        'sealedKeyParameters', r.sealed_key_parameters),
      'commitment', encode(r.review_commitment, 'hex'),
      'terms', jsonb_build_object('companyId', t.company_id, 'envelopeId', t.envelope_id,
        'reviewRevisionId', t.review_revision_id, 'reviewRevisionNumber', t.review_revision_number,
        'purpose', t.purpose, 'mode', t.mode,
        'reviewer', jsonb_build_object('userId', t.reviewer_id, 'membershipId', t.reviewer_membership_id,
          'membershipUpdatedAt', t.reviewer_membership_updated_at),
        'expiresAt', t.expires_at, 'disclosureVersion', t.disclosure_version,
        'accessLoggingVersion', t.access_logging_version, 'electronicConsentVersion', t.electronic_consent_version,
        'privateEvidenceRetentionVersion', t.private_evidence_retention_version,
        'assembler', case when t.assembler_id is not null then jsonb_build_object(
          'userId', t.assembler_id, 'membershipId', t.assembler_membership_id,
          'membershipUpdatedAt', t.assembler_membership_updated_at) end,
        'consentApprovalRevisionId', t.consent_approval_revision_id),
      'retentionPolicy', case when p.version is not null then jsonb_build_object('companyId', p.company_id,
        'purpose', p.purpose, 'mode', p.mode, 'version', p.version, 'retentionDays', p.retention_days) end,
      'routing', r.recipient_routing)
    from opencharter_private.signing_envelope_reviews as r
    join opencharter_private.signing_envelopes as e on (e.company_id, e.id) = (r.company_id, r.envelope_id)
    join opencharter_private.signing_review_terms as t
      on (t.company_id, t.envelope_id, t.review_revision_id) = (r.company_id, r.envelope_id, r.id)
    left join opencharter_private.signing_review_policy_versions as p
      on (p.company_id, p.purpose, p.mode, p.kind, p.version) =
        (t.company_id, t.purpose, t.mode, t.private_evidence_retention_kind, t.private_evidence_retention_version)
    where (r.company_id, r.envelope_id, r.id) = (${values(companyId, envelopeId, reviewRevisionId)});
  `);
  requireFixture(base.routing === "parallel" || base.routing === "serial");
  const { sealedKeyParameters, ...reviewIdentity } = base.review;
  const context = { ...reviewIdentity, purpose: base.envelope.purpose };
  const assignments = await readRows<Assignment>(
    db,
    "signing_envelope_recipients",
    [
      ...scope,
      "assignmentId",
      "principalId",
      "contactVersionId",
      "role",
      "routing",
      "serialSlot",
      "wrappedDeliveryContact",
    ],
    target,
    "assignment_id",
  );
  requireFixture(assignments.every(({ routing }) => routing === base.routing));
  const documents = await readRows<Document>(
    db,
    "signing_envelope_documents",
    [...scope, "documentId", "documentVersionId", "documentSlot", "pageCount"],
    target,
    "document_slot",
  );
  const grants = await readRows<Grant>(
    db,
    "signing_envelope_document_grants",
    [...identity, "assignmentId", "documentId", "documentVersionId", "access"],
    target,
  );
  const fields = await readRows<Field>(
    db,
    "signing_envelope_fields",
    [
      ...identity,
      "fieldId",
      "fieldSlot",
      "assignmentId",
      "documentId",
      "documentVersionId",
      "recipientRole",
      "kind",
      "pageCount",
      "pageNumber",
      "x",
      "y",
      "width",
      "height",
    ],
    target,
    "field_slot",
  );
  type Artifact = ReviewInput["artifacts"][number];
  const storedArtifacts = await readRows<
    Omit<Artifact, "frame" | "frameSha256"> & { frameSha256: string }
  >(
    db,
    "signing_reviewed_pdfs",
    [
      ...scope,
      "documentId",
      "documentVersionId",
      "documentSlot",
      "artifactPurpose",
      "resourceId",
      "ciphertextVersionId",
      "keyVersion",
      "sealedUploadId",
      "frameSha256",
    ],
    target,
  );
  const artifacts: Artifact[] = [];
  for (const { frameSha256, ...artifact } of includeFrames
    ? storedArtifacts
    : []) {
    const frame = await db.row<string>(`
      select to_jsonb(frame) from opencharter_private.signing_reviewed_pdfs
      where ${target} and resource_id = ${values(artifact.resourceId)};
    `);
    artifacts.push({
      ...artifact,
      frame: bytes(frame),
      frameSha256: bytes(frameSha256),
    });
  }
  const link = base.terms.consentApprovalRevisionId
    ? await readGovernanceLink(db, context)
    : ({ kind: "none" } as const);
  const review: ReviewInput = {
    envelope: base.envelope,
    review: { ...reviewIdentity, sealedKeyParameters },
    terms: base.terms,
    retentionPolicy: base.retentionPolicy,
    linkInventory: {
      ...context,
      links:
        link.kind === "governance-consent"
          ? [{ kind: link.kind, originId: link.binding.approvalRevisionId }]
          : [],
    },
    link,
    artifacts,
    assignment: {
      context,
      assignments,
      documents,
      grants,
      fields,
      review: plan(context, assignments, documents, grants, fields),
    },
  };
  const storedReview = {
    ...reviewIdentity,
    reviewCommitment: Buffer.from(base.commitment, "hex"),
  };
  return { review, storedReview };
}

async function seedGovernanceLink(
  db: FixtureSession,
  { binding, approval, requirements, sources, contacts }: GovernanceLink,
  admin: ReviewInput["terms"]["reviewer"],
  wrapped: NonNullable<ReviewInput["envelope"]["wrappedEnvelopeKey"]>,
  directorContacts?: IsolatedDirectorContacts,
) {
  const { companyId, approvalId, subjectId, approvalRevisionId } = binding;
  const { userId, membershipId, membershipUpdatedAt } = admin;
  const actor = {
    actorId: userId,
    actorMembershipId: membershipId,
    actorMembershipUpdatedAt: membershipUpdatedAt,
  };
  const revisionNumber = binding.approvalRevisionNumber;
  const revision = { companyId, approvalId, subjectId, revisionNumber };
  const appointment = (index: number) => requirements.requiredDirectors[index];
  const [first, second] = binding.directors;
  const evidenceWrapper = { ...wrapped, ciphertext: "AA" };

  const evidence = contacts.map(({ evidenceVersionId }) => ({
    documentId: randomUUID(),
    documentVersionId: evidenceVersionId,
  }));
  for (const { documentId, documentVersionId } of [...sources, ...evidence]) {
    await db.tag(
      `insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
        values (${values(companyId, documentId, "Fictional Source", "governance", "governance", userId)});`,
      "INSERT 0 1",
    );
    await db.tag(
      `insert into public.document_versions
        (company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by)
        values (${values(companyId, documentId, documentVersionId, 1, "application/pdf", 0, "0".repeat(64))},
          ${values({ ...evidenceWrapper, ciphertext: "" })}::jsonb, ${values(userId)});`,
      "INSERT 0 1",
    );
  }
  for (const [index, director] of requirements.requiredDirectors.entries()) {
    const { personId, appointmentId, appointmentUpdatedAt } = director;
    const name = "Fictional Director " + (index + 1);
    await db.tag(
      `insert into public.people (company_id, id, name, created_at, updated_at, created_by)
        values (${values(companyId, personId, name)},
          ${values(appointmentUpdatedAt)}::timestamptz, ${values(appointmentUpdatedAt)}::timestamptz, ${values(userId)});`,
      "INSERT 0 1",
    );
    await db.tag(
      `insert into public.roles_held (company_id, id, person_id, kind, title, starts_on, created_at, updated_at, created_by)
        values (${values(companyId, appointmentId, personId, "director", "Fictional Director Term")},
          date '2020-01-01', ${values(appointmentUpdatedAt)}::timestamptz,
          ${values(appointmentUpdatedAt)}::timestamptz, ${values(userId)});`,
      "INSERT 0 1",
    );
  }
  await insert(
    db,
    "signing_director_contact_revisions",
    contacts.map(({ contactRevisionId, ...contact }, index) => ({
      ...contact,
      ...actor,
      id: contactRevisionId,
      revisionNumber: 1,
      keyVersion: 1,
      recordedAt: membershipUpdatedAt,
      wrappedMailbox:
        directorContacts?.sealContact(
          { ...contact, contactRevisionId },
          index,
        ) ?? evidenceWrapper,
    })),
  );
  const predecessorId = randomUUID();
  await insert(db, "governance_consent_approval_revisions", [
    {
      ...revision,
      ...actor,
      id: predecessorId,
      revisionNumber: 1,
      state: "pending",
      contentCommitment: bytea(approval.contentCommitment),
    },
  ]);
  await insert(db, "governance_consent_approval_revisions", [
    {
      ...revision,
      predecessorId,
      ...actor,
      id: approvalRevisionId,
      state: approval.state,
      contentCommitment: bytea(approval.contentCommitment),
    },
  ]);
  await insert(db, "governance_consent_requirements", [
    {
      ...revision,
      revisionId: approvalRevisionId,
      sourceMode: requirements.sourceMode,
      sourceCount: requirements.sourceCount,
      firstPersonId: appointment(0).personId,
      firstAppointmentId: appointment(0).appointmentId,
      firstAppointmentUpdatedAt: appointment(0).appointmentUpdatedAt,
      secondPersonId: appointment(1).personId,
      secondAppointmentId: appointment(1).appointmentId,
      secondAppointmentUpdatedAt: appointment(1).appointmentUpdatedAt,
    },
  ]);
  await insert(
    db,
    "governance_consent_sources",
    sources.map(({ documentId, documentVersionId, sourceMode }, index) => ({
      companyId,
      revisionId: approvalRevisionId,
      sourceSlot: index + 1,
      sourceMode,
      documentId,
      documentVersionId,
    })),
  );
  const { envelopeId, reviewRevisionId, reviewRevisionNumber, mode } = binding;
  await insert(db, "governance_consent_review_links", [
    {
      companyId,
      approvalId,
      subjectId,
      approvalRevisionNumber: revisionNumber,
      approvalRevisionId,
      envelopeId,
      reviewRevisionId,
      reviewRevisionNumber,
      mode,
      reviewerId: userId,
      reviewerMembershipId: membershipId,
      reviewerMembershipUpdatedAt: membershipUpdatedAt,
      firstPersonId: first.personId,
      firstContactRecordId: first.contactRecordId,
      firstContactRevisionId: first.contactRevisionId,
      firstEvidenceVersionId: first.evidenceVersionId,
      firstAssignmentId: first.assignmentId,
      firstDeliveryContactVersionId: first.deliveryContactVersionId,
      secondPersonId: second.personId,
      secondContactRecordId: second.contactRecordId,
      secondContactRevisionId: second.contactRevisionId,
      secondEvidenceVersionId: second.evidenceVersionId,
      secondAssignmentId: second.assignmentId,
      secondDeliveryContactVersionId: second.deliveryContactVersionId,
    },
  ]);
}

export async function seedIsolatedNoticeReview(
  db: FixtureSession,
  name: string,
  signing: boolean,
  serial = false,
  format: "standard" | "sealed" = "standard",
  companyId: string = randomUUID(),
  drawing?: SignatureDrawing,
  directorContacts?: IsolatedDirectorContacts,
  reviewExpiresAt?: string,
) {
  const checkedProfile = process.env.OC_CHECKED_DOCUMENT_FIXTURE;
  if (checkedProfile === "standard" || checkedProfile === "sealed") {
    const sealed = checkedProfile === "sealed";
    companyId = `00000000-0000-4000-8000-000000000${
      signing ? (sealed ? "259" : "257") : sealed ? "260" : "258"
    }`;
    if (signing && sealed) format = "sealed";
  }
  requireFixture(format === "standard" || signing);
  const rendered = drawing?.input.reviewInput;
  const input: ReviewInput = rendered
    ? {
        ...rendered,
        envelope: {
          ...rendered.envelope,
          mode: "standard",
          purpose: "signing",
        },
        retentionPolicy: {
          ...rendered.retentionPolicy,
          mode: "standard",
          purpose: "signing",
        },
        assignment: {
          ...rendered.assignment,
          review: plan(
            rendered.assignment.context,
            rendered.assignment.assignments,
            rendered.assignment.documents,
            rendered.assignment.grants,
            rendered.assignment.fields,
          ),
        },
      }
    : {
        ...fixture(format, signing ? "signing" : "secure-send", 3),
        link: { kind: "none" },
      };
  const userId = randomUUID();
  const { envelopeId, purpose, mode } = input.envelope;
  const { reviewRevisionId, reviewRevisionNumber } = input.review;
  const company = values(companyId);
  const coords = values(companyId, envelopeId);
  const reviewCoords = values(reviewRevisionId, reviewRevisionNumber);
  const fullReviewCoords = values(
    companyId,
    envelopeId,
    reviewRevisionId,
    reviewRevisionNumber,
  );
  const companyKey = input.envelope.wrappedEnvelopeKey ?? {
    ...input.assignment.assignments[0].wrappedDeliveryContact,
    ciphertext: "A".repeat(43),
  };

  await db.tag("begin;", "BEGIN");
  await db.tag(
    `insert into public.companies (id, name) values (${values(companyId, name)});`,
    "INSERT 0 1",
  );
  await db.tag(
    `insert into auth.users (id, email, email_confirmed_at, is_anonymous)
      values (${values(userId, userId + "@example.test")}, clock_timestamp(), false);`,
    "INSERT 0 1",
  );
  const reviewer = await db.row<ReviewInput["terms"]["reviewer"]>(`
    with member as (
      insert into public.memberships (company_id, user_id, role)
      values (${values(companyId, userId)}, 'admin') returning *
    )
    select jsonb_build_object('userId', user_id, 'membershipId', id, 'membershipUpdatedAt', updated_at)
    from member;
  `);
  await db.tag(
    `insert into public.company_keys (company_id, wrapped_key, created_by)
      values (${company}, ${values({ ...companyKey, masterKeyVersion: 1 })}::jsonb, ${values(userId)});`,
    "INSERT 0 1",
  );

  input.envelope.companyId = companyId;
  input.review.companyId = companyId;
  input.linkInventory.companyId = companyId;
  input.terms = {
    ...input.terms,
    companyId,
    reviewer,
    assembler: mode === "sealed" ? reviewer : null,
    expiresAt:
      reviewExpiresAt ??
      new Date(Date.now() + 60 * 60 * 1000).toISOString().replace("Z", "457Z"),
  };
  if (input.retentionPolicy) input.retentionPolicy.companyId = companyId;
  const { assignments, documents, fields, grants, context } = input.assignment;
  context.companyId = companyId;
  if (serial) {
    requireFixture(signing && assignments.length > 1);
    for (const [index, assignment] of assignments.entries()) {
      assignment.routing = "serial";
      assignment.serialSlot = index + 1;
    }
  }
  for (const row of [
    ...assignments,
    ...documents,
    ...grants,
    ...fields,
    ...input.artifacts,
  ]) {
    row.companyId = companyId;
  }
  if (!drawing) {
    documents.reverse();
    for (const [index, document] of documents.entries()) {
      document.documentSlot = index + 1;
    }
  }
  for (const artifact of input.artifacts) {
    const document = documents.find(
      (row) => row.documentId === artifact.documentId,
    );
    requireFixture(document);
    artifact.documentSlot = document.documentSlot;
  }
  const reviewGrants = drawing
    ? grants
    : grants
        .filter(
          (grant) =>
            mode === "sealed" ||
            grant.assignmentId !== assignments[0].assignmentId ||
            grant.documentId !== documents[1].documentId,
        )
        .reverse();
  for (const grant of reviewGrants) {
    grant.access =
      mode === "standard" && grant.documentId === documents[0].documentId
        ? permissions[0]
        : permissions[1];
  }
  input.assignment.grants = reviewGrants;
  input.assignment.review = plan(
    context,
    assignments,
    documents,
    reviewGrants,
    fields,
  );
  if (directorContacts) {
    requireFixture(input.link.kind === "governance-consent");
    for (const [index, assignment] of assignments.entries()) {
      assignment.wrappedDeliveryContact = directorContacts.sealDelivery(
        assignment,
        index,
      );
    }
  }
  if (input.link.kind === "governance-consent") {
    input.link.approval.author = reviewer;
    input.link.binding.reviewer = reviewer;
  }
  if (checkedProfile === "standard" || checkedProfile === "sealed") {
    const { seedCheckedDocumentArtifacts } =
      await import("./isolated-checked-document-artifacts.ts");
    await seedCheckedDocumentArtifacts(input);
  }
  const computed = computeReviewCommitment(input);
  requireFixture(computed.success);

  const policies = [
    {
      kind: "disclosure",
      version: input.terms.disclosureVersion,
      retentionDays: null,
    },
    {
      kind: "access-logging",
      version: input.terms.accessLoggingVersion,
      retentionDays: null,
    },
  ];
  await insert(
    db,
    "signing_review_policy_versions",
    [
      ...policies,
      ...(input.retentionPolicy
        ? [
            { kind: "electronic-consent", version: 1, retentionDays: null },
            {
              kind: "private-evidence-retention",
              version: input.retentionPolicy.version,
              retentionDays: input.retentionPolicy.retentionDays,
            },
          ]
        : []),
    ].map((policy) => ({ companyId, purpose, mode, ...policy })),
  );
  const { envelopeId: id, ...envelope } = input.envelope;
  await insert(db, "signing_envelopes", [{ ...envelope, id }]);
  await insert(db, "signing_envelope_reviews", [
    {
      companyId,
      envelopeId,
      id: reviewRevisionId,
      revisionNumber: reviewRevisionNumber,
      mode,
      reviewCommitment: bytea(computed.commitment),
      recipientRouting: serial ? "serial" : "parallel",
      sealedKeyParameters: input.review.sealedKeyParameters,
    },
  ]);
  await insert(db, "signing_envelope_recipients", assignments);
  await insert(db, "signing_envelope_documents", documents);
  await insert(db, "signing_envelope_document_grants", reviewGrants);
  // Keep the seven-field drawing fixture inside the bounded database pipe.
  for (const field of fields) {
    await insert(db, "signing_envelope_fields", [field]);
  }
  for (const { frame, frameSha256, ...artifact } of input.artifacts) {
    await insertArtifact(
      db,
      { ...artifact, frameSha256: bytea(frameSha256) },
      frame,
    );
  }
  await db.tag(
    `update opencharter_private.signing_envelopes set state = 'reviewed',
      (current_review_revision_id, current_review_revision_number) = (${reviewCoords})
      where (company_id, id) = (${coords});`,
    "UPDATE 1",
  );
  if (input.link.kind === "governance-consent") {
    await seedGovernanceLink(
      db,
      input.link,
      reviewer,
      companyKey,
      directorContacts,
    );
  }
  const {
    expiresAt,
    disclosureVersion,
    accessLoggingVersion,
    electronicConsentVersion,
    privateEvidenceRetentionVersion,
    assembler,
  } = input.terms;
  await insert(db, "signing_review_terms", [
    {
      ...context,
      reviewerId: reviewer.userId,
      reviewerMembershipId: reviewer.membershipId,
      reviewerMembershipUpdatedAt: reviewer.membershipUpdatedAt,
      assemblerId: assembler?.userId ?? null,
      assemblerMembershipId: assembler?.membershipId ?? null,
      assemblerMembershipUpdatedAt: assembler?.membershipUpdatedAt ?? null,
      expiresAt,
      disclosureVersion,
      accessLoggingVersion,
      electronicConsentVersion,
      privateEvidenceRetentionVersion,
      consentApprovalRevisionId: input.terms.consentApprovalRevisionId,
    },
  ]);
  await db.tag("commit;", "COMMIT");

  const { storedReview } = await readIsolatedNoticeReview(
    db,
    companyId,
    envelopeId,
    reviewRevisionId,
  );
  await db.tag(
    `insert into opencharter_private.signing_delivery_decisions
        (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode, review_commitment,
          administrator_id, administrator_membership_id, administrator_membership_updated_at, action, operation_id, evidence_id)
      values (${fullReviewCoords}, ${values(purpose, mode)}, decode('${storedReview.reviewCommitment.toString("hex")}', 'hex'),
        ${values(reviewer.userId, reviewer.membershipId)}, ${values(reviewer.membershipUpdatedAt)}::timestamptz,
        '${signing ? "approve_send" : "approve_share"}', gen_random_uuid(), gen_random_uuid());`,
    "INSERT 0 1",
  );
}
