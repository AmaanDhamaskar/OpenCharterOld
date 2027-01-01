// SPDX-License-Identifier: AGPL-3.0-or-later

import { throws } from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { generateCompanyKey, loadMasterKey } from "../company-keys.ts";
import {
  generateWrappedEnvelopeKey,
  unwrapEnvelopeKey,
} from "../envelope-keys.ts";
import {
  openEnvelopePayload,
  sealEnvelopePayload,
} from "../envelope-payloads.ts";
import {
  fixtureSession,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import {
  fixturePdfBudget,
  type FixtureArtifact,
  type FixtureReceipt,
} from "./confidentiality-browser.fixture.ts";
import { markedFixturePdf } from "./confidentiality-pdf.fixture.ts";
import {
  sealedKeyParametersSchema,
  type SealedKeyParameters,
} from "./payloads.ts";
import { decodeSealedPdfFrame } from "./shared-pdf-frame.ts";
import {
  decodeStandardPdfFrame,
  encodeStandardPdfFrame,
} from "../standard-pdf-frame.ts";

export function check(condition: unknown, label: string): asserts condition {
  if (!condition) throw new Error(label);
}

function artifactPlan(companyId: string): [FixtureArtifact, FixtureArtifact] {
  const common = {
    companyId,
    envelopeId: randomUUID(),
    revision: 1,
    reviewRevisionId: randomUUID(),
    documentId: randomUUID(),
    documentSlot: 1,
    sourceVersionId: randomUUID(),
  };
  return [
    {
      context: { ...common, purpose: "document", resourceId: randomUUID() },
      version: randomUUID(),
      upload: randomUUID(),
    },
    {
      context: {
        ...common,
        purpose: "normalized-pdf",
        resourceId: randomUUID(),
      },
      version: randomUUID(),
      upload: null,
    },
  ];
}

const fixtureTimestamp = "2026-01-01T00:00:00+00:00";
const reviewCommitment = "synthetic review scope";

type FrameInput = { version: string; frame: string; frameSha256: string };
type DatabaseRows = Record<string, Record<string, unknown>[]>;
type StoredArtifact = {
  artifact_purpose: string;
  resource_id: string;
  ciphertext_version_id: string;
  sealed_upload_id: string | null;
  key_version: number | null;
  frame: string;
  frame_sha256: string;
};
type Keys = {
  key_version: number | null;
  wrapped_envelope_key: unknown;
  standard_key_company_id: string | null;
  wrapped_key: unknown;
};

async function seedTenant(db: FixtureSession, companyId: string) {
  const actor = randomUUID();
  await db.tag(
    "insert into auth.users (id, email_confirmed_at) values (" +
      values(actor) +
      ", now());",
    "INSERT 0 1",
  );
  await db.tag(
    "insert into public.companies (id, name) values (" +
      values(companyId, "Synthetic confidentiality fixture") +
      ");",
    "INSERT 0 1",
  );
  await db.tag(
    "insert into public.memberships (company_id, user_id, role) values (" +
      values(companyId, actor, "admin") +
      ");",
    "INSERT 0 1",
  );
  return actor;
}

async function seedReview(
  db: FixtureSession,
  {
    companyId,
    envelopeId,
    reviewRevisionId,
    documentId,
    sourceVersionId,
  }: FixtureArtifact["context"],
  parameters: SealedKeyParameters | null,
  wrapped: object | null,
) {
  const mode = parameters ? "sealed" : "standard";
  await db.tag(
    "insert into opencharter_private.signing_envelopes " +
      "(company_id, id, purpose, mode, key_version, wrapped_envelope_key, created_at, updated_at) values (" +
      values(
        companyId,
        envelopeId,
        "signing",
        mode,
        wrapped ? 1 : null,
        wrapped,
      ) +
      "::jsonb, " +
      values(fixtureTimestamp) +
      "::timestamptz, " +
      values(fixtureTimestamp) +
      "::timestamptz);",
    "INSERT 0 1",
  );
  await db.tag(
    "insert into opencharter_private.signing_envelope_reviews " +
      "(company_id, envelope_id, id, revision_number, mode, sealed_key_parameters, review_commitment, created_at) values (" +
      values(companyId, envelopeId, reviewRevisionId, 1, mode, parameters) +
      "::jsonb, sha256(convert_to(" +
      values(reviewCommitment) +
      ", 'UTF8')), " +
      values(fixtureTimestamp) +
      "::timestamptz);",
    "INSERT 0 1",
  );
  await db.tag(
    "insert into opencharter_private.signing_envelope_documents " +
      "(company_id, envelope_id, review_revision_id, review_revision_number, document_id, " +
      "document_version_id, document_slot, page_count, purpose, mode) values (" +
      values(
        companyId,
        envelopeId,
        reviewRevisionId,
        1,
        documentId,
        sourceVersionId,
        1,
        1,
        "signing",
        mode,
      ) +
      ");",
    "INSERT 0 1",
  );
}

function selector({
  companyId,
  envelopeId,
  reviewRevisionId,
}: FixtureArtifact["context"]) {
  return (
    "(company_id, envelope_id, review_revision_id) = (" +
    values(companyId, envelopeId, reviewRevisionId) +
    ")"
  );
}

function completeSet(
  context: FixtureArtifact["context"],
  mode: "sealed" | "standard",
) {
  return (
    "opencharter_private.check_signing_reviewed_pdf_set(" +
    values(
      context.companyId,
      context.envelopeId,
      context.reviewRevisionId,
      1,
      "signing",
      mode,
      1,
      null,
    ) +
    ", array(select m from public.memberships m where company_id = " +
    values(context.companyId) +
    " and role = 'admin'))"
  );
}

async function addFrame(
  db: FixtureSession,
  { context, version, upload }: FixtureArtifact,
  input: FrameInput,
  mode: "sealed" | "standard",
) {
  const {
    companyId,
    envelopeId,
    reviewRevisionId,
    documentId,
    sourceVersionId,
    documentSlot,
    resourceId,
  } = context;
  const purpose =
    mode === "standard" && context.purpose === "document"
      ? "input-pdf"
      : context.purpose;
  await db.tag(
    "insert into opencharter_private.signing_reviewed_pdfs " +
      "(company_id, envelope_id, review_revision_id, review_revision_number, document_id, " +
      "document_version_id, document_slot, purpose, mode, artifact_purpose, resource_id, " +
      "ciphertext_version_id, key_version, sealed_upload_id, frame, frame_sha256) values (" +
      values(
        companyId,
        envelopeId,
        reviewRevisionId,
        1,
        documentId,
        sourceVersionId,
        documentSlot,
        "signing",
        mode,
        purpose,
        resourceId,
        version,
        mode === "standard" ? 1 : null,
        upload,
      ) +
      ", decode(" +
      values(input.frame) +
      ", 'hex'), decode(" +
      values(input.frameSha256) +
      ", 'hex'));",
    "INSERT 0 1",
  );
}

async function keys(
  db: FixtureSession,
  { companyId, envelopeId }: FixtureArtifact["context"],
) {
  return db.row<Keys>(
    "select jsonb_build_object('key_version', e.key_version, " +
      "'wrapped_envelope_key', e.wrapped_envelope_key, 'standard_key_company_id', e.standard_key_company_id, " +
      "'wrapped_key', k.wrapped_key) from opencharter_private.signing_envelopes e " +
      "left join public.company_keys k on k.company_id = e.standard_key_company_id " +
      "where (e.company_id, e.id) = (" +
      values(companyId, envelopeId) +
      ");",
  );
}

async function databaseSnapshot(db: FixtureSession): Promise<DatabaseRows> {
  const tables = await db.row<string[]>(
    "select jsonb_agg(n.nspname || '.' || c.relname order by n.nspname, c.relname) " +
      "from pg_class c join pg_namespace n on n.oid = c.relnamespace " +
      "where c.relkind in ('r', 'p', 'm') and n.nspname <> 'information_schema' " +
      "and left(n.nspname, 3) <> 'pg_';",
  );
  const snapshot: DatabaseRows = {};
  for (const table of tables) {
    check(
      /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(table),
      "Unexpected inventory relation.",
    );
    snapshot[table] = await db.row(
      "select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from only " +
        table +
        " r;",
    );
  }
  return snapshot;
}

function matchesSnapshot(actual: DatabaseRows, expected: DatabaseRows) {
  return (
    Object.keys(actual).length === Object.keys(expected).length &&
    Object.entries(expected).every(([table, rows]) => {
      const remaining = actual[table]?.slice();
      if (!remaining || remaining.length !== rows.length) return false;
      return rows.every((row) => {
        const index = remaining.findIndex((candidate) =>
          isDeepStrictEqual(candidate, row),
        );
        if (index < 0) return false;
        remaining.splice(index, 1);
        return true;
      });
    })
  );
}

function expectedSealedRows(
  plan: readonly FixtureArtifact[],
  parameters: SealedKeyParameters,
  frames: readonly FrameInput[],
): DatabaseRows {
  const { context } = plan[0];
  const binding = {
    company_id: context.companyId,
    envelope_id: context.envelopeId,
    mode: "sealed",
  };
  const document = {
    ...binding,
    review_revision_id: context.reviewRevisionId,
    review_revision_number: context.revision,
    document_id: context.documentId,
    document_version_id: context.sourceVersionId,
    document_slot: context.documentSlot,
    purpose: "signing",
  };
  return {
    "opencharter_private.signing_envelopes": [
      {
        company_id: context.companyId,
        id: context.envelopeId,
        mode: "sealed",
        purpose: "signing",
        state: "draft",
        current_review_revision_id: null,
        current_review_revision_number: null,
        key_version: null,
        wrapped_envelope_key: null,
        standard_key_company_id: null,
        journal_head_sequence: null,
        journal_head_digest: null,
        retired_consent_review_revision_number: 0,
        created_at: fixtureTimestamp,
        updated_at: fixtureTimestamp,
      },
    ],
    "opencharter_private.signing_envelope_reviews": [
      {
        ...binding,
        id: context.reviewRevisionId,
        revision_number: context.revision,
        recipient_routing: null,
        review_commitment:
          "\\x" + createHash("sha256").update(reviewCommitment).digest("hex"),
        sealed_key_parameters: parameters,
        created_at: fixtureTimestamp,
      },
    ],
    "opencharter_private.signing_envelope_documents": [
      { ...document, page_count: 1 },
    ],
    "opencharter_private.signing_reviewed_pdfs": plan.map(
      (artifact, index) => ({
        ...document,
        artifact_purpose: artifact.context.purpose,
        resource_id: artifact.context.resourceId,
        ciphertext_version_id: artifact.version,
        key_version: null,
        sealed_upload_id: artifact.upload,
        frame: "\\x" + frames[index].frame,
        frame_sha256: "\\x" + frames[index].frameSha256,
      }),
    ),
  };
}

function validFrame(value: unknown): value is FrameInput {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<FrameInput>;
  return (
    Object.keys(item).length === 3 &&
    typeof item.version === "string" &&
    typeof item.frame === "string" &&
    item.frame.length <= 2 * (fixturePdfBudget + 33) &&
    /^(?:[0-9a-f]{2})+$/.test(item.frame) &&
    typeof item.frameSha256 === "string" &&
    /^[0-9a-f]{64}$/.test(item.frameSha256)
  );
}

export function fixtureStorage(container: string) {
  const db = fixtureSession(container, "sealed_confidentiality");
  const companyId = randomUUID();
  const plan = artifactPlan(companyId);
  const standard = artifactPlan(randomUUID()).map((artifact) => ({
    ...artifact,
    upload: null,
  }));
  const standardContext = standard[0].context;
  let baseline: DatabaseRows | undefined;
  let sealedRows: DatabaseRows | undefined;
  // This process never receives the passphrase or the sealed marker.
  const secret = randomBytes(32);
  process.env.APP_ENCRYPTION_KEY = secret.toString("base64");
  secret.fill(0);
  const master = loadMasterKey();
  delete process.env.APP_ENCRYPTION_KEY;

  async function standardControl() {
    const [source, rendition] = standard;
    const { companyId, envelopeId, reviewRevisionId } = source.context;
    const actor = await seedTenant(db, companyId);
    const context = {
      mode: "standard",
      companyId,
      envelopeId,
      keyVersion: 1,
    } as const;
    const companyKey = generateCompanyKey();
    const { envelopeKey, wrappedKey } = generateWrappedEnvelopeKey(
      companyKey,
      context,
    );
    const pdf = markedFixturePdf(randomBytes(16).toString("hex"));
    try {
      const wrappedCompanyKey = master.wrapCompanyKey(companyId, companyKey);
      await db.tag(
        "insert into public.company_keys (company_id, wrapped_key, created_by) values (" +
          values(companyId, wrappedCompanyKey) +
          "::jsonb, " +
          values(actor) +
          ");",
        "INSERT 0 1",
      );
      await seedReview(db, source.context, null, wrappedKey);
      for (const artifact of standard) {
        const purpose = artifact === source ? "input-pdf" : "normalized-pdf";
        const payload = sealEnvelopePayload(
          envelopeKey,
          {
            ...context,
            reviewRevisionId,
            resourceId: artifact.context.resourceId,
            purpose,
          },
          pdf,
        );
        const { frame, frameSha256 } = encodeStandardPdfFrame(
          payload,
          purpose,
          fixturePdfBudget,
        );
        await addFrame(
          db,
          artifact,
          {
            version: artifact.version,
            frame: frame.toString("hex"),
            frameSha256,
          },
          "standard",
        );
      }
      check(
        await db.row(
          "select to_jsonb(" + completeSet(source.context, "standard") + ");",
        ),
        "Standard review is incomplete.",
      );

      const storedKeys = await keys(db, source.context);
      const stored = await db.row<StoredArtifact>(
        "select to_jsonb(p) from opencharter_private.signing_reviewed_pdfs p where " +
          selector(rendition.context) +
          " and artifact_purpose = 'normalized-pdf';",
      );
      const fromMaster = master.unwrapCompanyKey(
        companyId,
        storedKeys.wrapped_key,
      );
      try {
        const fromCompany = unwrapEnvelopeKey(
          fromMaster,
          context,
          storedKeys.wrapped_envelope_key,
        );
        try {
          const frame = Buffer.from(stored.frame.slice(2), "hex");
          const { payload, frameSha256 } = decodeStandardPdfFrame(
            frame,
            "normalized-pdf",
            fixturePdfBudget,
          );
          check(
            stored.frame_sha256 === "\\x" + frameSha256,
            "Standard stored digest changed.",
          );
          const reopened = openEnvelopePayload(
            fromCompany,
            {
              ...context,
              reviewRevisionId,
              resourceId: stored.resource_id,
              purpose: "normalized-pdf",
            },
            payload,
          );
          try {
            check(
              reopened.equals(pdf),
              "Standard master-key control could not open the stored PDF.",
            );
          } finally {
            reopened.fill(0);
          }
        } finally {
          fromCompany.fill(0);
        }
      } finally {
        fromMaster.fill(0);
      }
    } finally {
      companyKey.fill(0);
      envelopeKey.fill(0);
      pdf.fill(0);
    }
  }

  async function initialize() {
    const timeZone = await db.row(
      "select to_jsonb(set_config('TimeZone', 'UTC', false));",
    );
    check(timeZone === "UTC", "Unexpected fixture time zone.");
    await standardControl();
    // Establish tenant metadata before the controller generates sealed inputs.
    await seedTenant(db, companyId);
  }

  async function captureBaseline() {
    baseline = await databaseSnapshot(db);
  }

  async function persist(value: unknown) {
    check(value && typeof value === "object", "Invalid fixture upload.");
    const { parameters, frames } = value as {
      parameters: unknown;
      frames: unknown;
    };
    check(
      Object.keys(value).length === 2 &&
        Array.isArray(frames) &&
        frames.length === 2,
      "Invalid fixture upload.",
    );
    const profile = sealedKeyParametersSchema.parse(parameters);
    const [source, rendition] = plan;
    for (const [index, artifact] of plan.entries()) {
      const frame: unknown = frames[index];
      check(
        validFrame(frame) && frame.version === artifact.version,
        "Invalid fixture frame identity.",
      );
      const measured = await decodeSealedPdfFrame(
        Buffer.from(frame.frame, "hex"),
        artifact.context.purpose,
        fixturePdfBudget,
      );
      check(
        measured.frameSha256 === frame.frameSha256,
        "Invalid fixture frame digest.",
      );
    }

    await db.tag("begin;", "BEGIN");
    try {
      await seedReview(db, source.context, profile, null);
      await addFrame(db, source, frames[0], "sealed");
      check(
        (await db.row(
          "select to_jsonb(" + completeSet(source.context, "sealed") + ");",
        )) === false,
        "An incomplete sealed review was accepted.",
      );
      await addFrame(db, rendition, frames[1], "sealed");
      check(
        await db.row(
          "select to_jsonb(" + completeSet(source.context, "sealed") + ");",
        ),
        "Sealed review is incomplete.",
      );
      await db.tag("commit;", "COMMIT");
    } catch (error) {
      await db.tag("rollback;", "ROLLBACK");
      throw error;
    }
    sealedRows = expectedSealedRows(plan, profile, frames);
  }

  async function receipts() {
    return db.row<FixtureReceipt[]>(
      "select jsonb_agg(jsonb_build_object(" +
        "'context', jsonb_build_object('companyId', p.company_id, 'envelopeId', p.envelope_id, " +
        "'reviewRevisionId', p.review_revision_id, 'revision', p.review_revision_number, " +
        "'resourceId', p.resource_id, 'documentId', p.document_id, 'documentSlot', p.document_slot, " +
        "'sourceVersionId', p.document_version_id, 'purpose', p.artifact_purpose), " +
        "'version', p.ciphertext_version_id, 'upload', p.sealed_upload_id, " +
        "'frameSha256', encode(p.frame_sha256, 'hex'), 'parameters', r.sealed_key_parameters) order by p.artifact_purpose) " +
        "from opencharter_private.signing_reviewed_pdfs p join opencharter_private.signing_envelope_reviews r " +
        "on (p.company_id, p.envelope_id, p.review_revision_id) = (r.company_id, r.envelope_id, r.id) " +
        "where (p.company_id, p.envelope_id, p.review_revision_id) = (" +
        values(
          companyId,
          plan[0].context.envelopeId,
          plan[0].context.reviewRevisionId,
        ) +
        ");",
    );
  }

  async function release(slot: number, version: string) {
    const binding = plan.find(
      (artifact) =>
        artifact.version === version && artifact.context.documentSlot === slot,
    );
    if (!binding) return undefined;
    const record = await db.row<StoredArtifact>(
      "select to_jsonb(p) from opencharter_private.signing_reviewed_pdfs p where " +
        selector(binding.context) +
        " and (document_slot, ciphertext_version_id, resource_id) = (" +
        values(slot, version, binding.context.resourceId) +
        ");",
    );
    check(
      record.key_version === null &&
        record.artifact_purpose === binding.context.purpose &&
        record.sealed_upload_id === binding.upload,
      "Stored sealed binding changed.",
    );
    const frame = Buffer.from(record.frame.slice(2), "hex");
    const { frameSha256 } = await decodeSealedPdfFrame(
      frame,
      binding.context.purpose,
      fixturePdfBudget,
    );
    check(
      record.frame_sha256 === "\\x" + frameSha256,
      "Stored sealed digest changed.",
    );
    if (binding.context.purpose === "normalized-pdf") {
      const measured = { frameBytes: frame.length, frameSha256 };
      const descriptor = {
        kind: "sealed-ciphertext",
        bytes: frame.length,
        sha256: frameSha256,
      };
      const outputCheck = (output: object) =>
        "select to_jsonb(opencharter_private.check_signing_document_release_output('sealed', 'download', " +
        values(measured) +
        "::jsonb, " +
        values(output) +
        "::jsonb));";
      check(
        await db.row(outputCheck(descriptor)),
        "The release descriptor refused exact ciphertext.",
      );
      check(
        (await db.row(
          outputCheck({ ...descriptor, kind: "normalized-pdf" }),
        )) === false,
        "The release descriptor accepted plaintext in sealed mode.",
      );
    }
    return frame;
  }

  async function inventory() {
    check(baseline && sealedRows, "Missing sealed database inventory inputs.");
    const stored = await keys(db, plan[0].context);
    check(
      Object.values(stored).every((value) => value === null),
      "Sealed storage references deployment key material.",
    );
    const standardKeys = await keys(db, standardContext);
    const fromMaster = master.unwrapCompanyKey(
      standardContext.companyId,
      standardKeys.wrapped_key,
    );
    try {
      throws(
        () =>
          master.unwrapCompanyKey(companyId, standardKeys.wrapped_key).fill(0),
        "A valid standard company wrap opened under the sealed tenant.",
      );
      throws(
        () =>
          unwrapEnvelopeKey(
            fromMaster,
            {
              mode: "standard",
              companyId,
              envelopeId: plan[0].context.envelopeId,
              keyVersion: 1,
            },
            standardKeys.wrapped_envelope_key,
          ).fill(0),
        "A valid standard envelope wrap opened under the sealed binding.",
      );
    } finally {
      fromMaster.fill(0);
    }

    const expected = { ...baseline };
    for (const [table, rows] of Object.entries(sealedRows)) {
      check(expected[table], "Missing permitted sealed relation.");
      expected[table] = [...expected[table], ...rows];
    }
    const actual = await databaseSnapshot(db);
    check(
      matchesSnapshot(actual, expected),
      "The disposable database changed outside the permitted sealed rows.",
    );
    const sinks = [
      "public.documents",
      "public.document_versions",
      "public.document_extraction_jobs",
      "public.document_extraction_results",
      "opencharter_private.agent_runs",
      "opencharter_private.agent_run_events",
    ];
    check(
      sinks.every((sink) => actual[sink]?.length === 0),
      "A Vault, extraction, search or Agent sink contains sealed material.",
    );

    // Probe changes to a different tenant and to an unscoped relation.
    for (const [statement, result] of [
      [
        "update public.companies set name = 'Unexpected fixture metadata' where id = " +
          values(standardContext.companyId) +
          ";",
        "UPDATE 1",
      ],
      [
        "insert into auth.sessions (id, user_id) select " +
          values(randomUUID()) +
          ", user_id from public.memberships where company_id = " +
          values(standardContext.companyId) +
          ";",
        "INSERT 0 1",
      ],
    ]) {
      await db.tag("begin;", "BEGIN");
      try {
        await db.tag(statement, result);
        check(
          !matchesSnapshot(await databaseSnapshot(db), expected),
          "The inventory missed a change outside the sealed tenant.",
        );
      } finally {
        await db.tag("rollback;", "ROLLBACK");
      }
    }
    const readable = await db.row<boolean>(
      "select to_jsonb(exists (select 1 from pg_roles r, pg_namespace n, pg_class c " +
        "where n.nspname = 'opencharter_private' and c.relnamespace = n.oid " +
        "and c.relname in ('signing_envelopes', 'signing_envelope_reviews', 'signing_reviewed_pdfs') " +
        "and r.rolname in ('anon', 'authenticated', 'authenticator', 'service_role') " +
        "and has_any_column_privilege(r.oid, c.oid, 'SELECT')));",
    );
    check(
      readable === false,
      "An application role can directly access private sealed rows.",
    );
    return Object.fromEntries(
      Object.entries(actual).filter(([, rows]) => rows.length > 0),
    );
  }

  return {
    plan,
    initialize,
    captureBaseline,
    persist,
    receipts,
    release,
    inventory,
    close: db.close,
  };
}
