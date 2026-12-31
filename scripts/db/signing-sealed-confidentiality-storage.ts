// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import {
  generateCompanyKey,
  loadMasterKey,
} from "../../packages/signing/src/company-keys.ts";
import {
  generateWrappedEnvelopeKey,
  unwrapEnvelopeKey,
} from "../../packages/signing/src/envelope-keys.ts";
import {
  openEnvelopePayload,
  sealEnvelopePayload,
} from "../../packages/signing/src/envelope-payloads.ts";
import {
  fixtureSession,
  values,
  type FixtureSession,
} from "../../packages/signing/src/guest-redemption/isolated-session.ts";
import {
  fixturePdfBudget,
  type FixtureArtifact,
  type FixtureReceipt,
} from "../../packages/signing/src/sealed/confidentiality-browser.fixture.ts";
import { markedFixturePdf } from "../../packages/signing/src/sealed/confidentiality-pdf.fixture.ts";
import {
  sealedKeyParametersSchema,
  type SealedKeyParameters,
} from "../../packages/signing/src/sealed/payloads.ts";
import { decodeSealedPdfFrame } from "../../packages/signing/src/sealed/shared-pdf-frame.ts";
import {
  decodeStandardPdfFrame,
  encodeStandardPdfFrame,
} from "../../packages/signing/src/standard-pdf-frame.ts";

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

type FrameInput = { version: string; frame: string; frameSha256: string };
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
      "(company_id, id, purpose, mode, key_version, wrapped_envelope_key) values (" +
      values(
        companyId,
        envelopeId,
        "signing",
        mode,
        wrapped ? 1 : null,
        wrapped,
      ) +
      "::jsonb);",
    "INSERT 0 1",
  );
  await db.tag(
    "insert into opencharter_private.signing_envelope_reviews " +
      "(company_id, envelope_id, id, revision_number, mode, sealed_key_parameters, review_commitment) values (" +
      values(companyId, envelopeId, reviewRevisionId, 1, mode, parameters) +
      "::jsonb, sha256('synthetic review scope'::bytea));",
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
  // This process never receives the passphrase or the sealed marker.
  const secret = randomBytes(32);
  process.env.APP_ENCRYPTION_KEY = secret.toString("base64");
  secret.fill(0);
  const master = loadMasterKey();
  delete process.env.APP_ENCRYPTION_KEY;

  async function standardControl() {
    const standard = artifactPlan(randomUUID()).map((artifact) => ({
      ...artifact,
      upload: null,
    }));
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
      await seedTenant(db, companyId);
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
    const stored = await keys(db, plan[0].context);
    check(
      Object.values(stored).every((value) => value === null),
      "Sealed storage references deployment key material.",
    );
    let refused = false;
    try {
      master.unwrapCompanyKey(companyId, stored.wrapped_key).fill(0);
    } catch {
      refused = true;
    }
    check(refused, "The deployment master key opened a sealed key reference.");

    const tables = await db.row<string[]>(
      "select jsonb_agg(table_schema || '.' || table_name) from information_schema.columns " +
        "where column_name = 'company_id' and table_schema in ('public', 'opencharter_private');",
    );
    const populated: Record<string, unknown> = {};
    for (const table of tables) {
      check(
        /^(public|opencharter_private)\.[a-z0-9_]+$/.test(table),
        "Unexpected inventory relation.",
      );
      const rows = await db.row(
        "select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from " +
          table +
          " r where r.company_id = " +
          values(companyId) +
          ";",
      );
      check(Array.isArray(rows), "Invalid inventory result.");
      if (rows.length) populated[table] = rows;
    }
    const sinks = [
      "public.documents",
      "public.document_versions",
      "public.document_extraction_jobs",
      "public.document_extraction_results",
      "opencharter_private.agent_runs",
      "opencharter_private.agent_run_events",
    ];
    check(
      sinks.every((sink) => tables.includes(sink) && !(sink in populated)),
      "A Vault, extraction, search or Agent sink contains sealed material.",
    );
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
    return populated;
  }

  return {
    plan,
    standardControl,
    persist,
    receipts,
    release,
    inventory,
    close: db.close,
  };
}
