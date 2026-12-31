// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { fixture } from "../review-commitment.fixture.ts";
import {
  computeReviewCommitment,
  verifyReviewCommitment,
} from "../review-commitment.ts";

type ReviewInput = ReturnType<typeof fixture>;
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

function insert(db: FixtureSession, table: string, rows: object[]) {
  if (rows.length === 0) return Promise.resolve();
  const columns = Object.keys(rows[0]).map(column).join(", ");
  const relation = "opencharter_private." + table;
  const records = rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [column(key), value]),
    ),
  );
  return db.tag(
    `insert into ${relation} (${columns})
      select ${columns} from jsonb_populate_recordset(null::${relation}, ${values(records)}::jsonb);`,
    `INSERT 0 ${rows.length}`,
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

export async function readIsolatedNoticeReview(
  db: FixtureSession,
  companyId: string,
  envelopeId: string,
  reviewRevisionId: string,
) {
  const target = `(company_id, envelope_id, review_revision_id) =
    (${values(companyId, envelopeId, reviewRevisionId)})`;
  const base = await db.row<{
    envelope: ReviewInput["envelope"];
    review: ReviewInput["review"];
    commitment: string;
    terms: ReviewInput["terms"];
    retentionPolicy: ReviewInput["retentionPolicy"];
    noLink: boolean;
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
      'noLink', not exists (
        select 1 from opencharter_private.governance_consent_review_links as l
        where (l.company_id, l.envelope_id, l.review_revision_id) =
          (t.company_id, t.envelope_id, t.review_revision_id)),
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
  requireFixture(
    base.noLink && (base.routing === "parallel" || base.routing === "serial"),
  );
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
    Omit<Artifact, "frame" | "frameSha256"> & {
      frame: string;
      frameSha256: string;
    }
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
      "frame",
      "frameSha256",
    ],
    target,
  );
  const review: ReviewInput = {
    envelope: base.envelope,
    review: { ...reviewIdentity, sealedKeyParameters },
    terms: base.terms,
    retentionPolicy: base.retentionPolicy,
    linkInventory: { ...context, links: [] },
    link: { kind: "none" },
    artifacts: storedArtifacts.map(({ frame, frameSha256, ...artifact }) => ({
      ...artifact,
      frame: bytes(frame),
      frameSha256: bytes(frameSha256),
    })),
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
  requireFixture(verifyReviewCommitment(review, storedReview).success);
  return { review, storedReview };
}

export async function seedIsolatedNoticeReview(
  db: FixtureSession,
  name: string,
  signing: boolean,
  serial = false,
  format: "standard" | "sealed" = "standard",
) {
  requireFixture(format === "standard" || signing);
  const input = fixture(format, signing ? "signing" : "secure-send", 3);
  const companyId = randomUUID();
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
    expiresAt: new Date(Date.now() + 60 * 60 * 1000)
      .toISOString()
      .replace("Z", "457Z"),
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
  documents.reverse();
  for (const [index, document] of documents.entries()) {
    document.documentSlot = index + 1;
  }
  for (const artifact of input.artifacts) {
    const document = documents.find(
      (row) => row.documentId === artifact.documentId,
    );
    requireFixture(document);
    artifact.documentSlot = document.documentSlot;
  }
  const reviewGrants = grants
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
  await insert(db, "signing_envelope_fields", fields);
  // Insert each source and rendition together to fit the fixture pipe.
  for (const document of documents) {
    const artifacts = input.artifacts
      .filter((artifact) => artifact.documentId === document.documentId)
      .map(({ frame, frameSha256, ...artifact }) => ({
        ...artifact,
        frame: bytea(frame),
        frameSha256: bytea(frameSha256),
      }));
    await insert(db, "signing_reviewed_pdfs", artifacts);
  }
  await db.tag(
    `update opencharter_private.signing_envelopes set state = 'reviewed',
      (current_review_revision_id, current_review_revision_number) = (${reviewCoords})
      where (company_id, id) = (${coords});`,
    "UPDATE 1",
  );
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
