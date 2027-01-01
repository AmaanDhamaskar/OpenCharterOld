// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import {
  requireFixture,
  values,
} from "../guest-redemption/isolated-session.ts";
import type { standardDrawingFixture } from "../pdf/standard-signing-mark-drawing.fixture.ts";
import { standardSigningProcessLimitBytes } from "../pdf/standard-signing-process.ts";
import {
  encryptDocumentReview,
  previewBytes,
} from "./prepared-document-frames.fixture.ts";
import { loadPreparedDocumentFrames } from "./prepared-document-frames.ts";
import { sha256 } from "./prepared-frame-input.ts";

export type CheckedDocumentArtifacts = Readonly<{
  sources: readonly {
    documentId: string;
    documentVersionId: string;
    pageCount: number;
    byteLength: number;
    pixels: number;
    bytes: Uint8Array;
  }[];
  pdfs: readonly Uint8Array[];
  key: () => Uint8Array<ArrayBuffer>;
}>;
const samples = new Map<string, CheckedDocumentArtifacts>();

// The psql fixture pipe caps a reply at 16 KiB, including JSON and metadata.
const maxFrameBytes = 7_000;

export async function seedCheckedDocumentArtifacts(
  input: Parameters<typeof encryptDocumentReview>[0],
) {
  for (const [index, field] of input.assignment.fields.entries()) {
    field.width = 4_000;
    field.height = 3_000;
    Object.assign(input.assignment.review.plan.fields[index].rect, {
      width: field.width,
      height: field.height,
    });
  }
  const sample = await encryptDocumentReview(input);
  requireFixture(
    input.artifacts.every(({ frame }) => frame.length <= maxFrameBytes),
  );
  samples.set(input.review.companyId, sample);
}

export function seededCheckedDocumentArtifacts(companyId: string) {
  const sample = samples.get(companyId);
  requireFixture(sample);
  return sample;
}

export async function checkedDocumentArtifactsFromDrawing(
  drawing: Awaited<ReturnType<typeof standardDrawingFixture>>,
): Promise<CheckedDocumentArtifacts> {
  const sources = await Promise.all(
    drawing.sourceSet.documents.map(async (source) => ({
      documentId: source.documentId,
      documentVersionId: source.documentVersionId,
      pageCount: source.pageCount,
      byteLength: source.byteLength,
      pixels: source.geometry.pixels,
      bytes: await source.copyBytes(),
    })),
  );
  const pdfs = await Promise.all(
    drawing.fresh.documents.map(
      async ({ pdf }) => new Uint8Array(await pdf.arrayBuffer()),
    ),
  );
  return {
    sources,
    pdfs,
    key: () => new Uint8Array(drawing.input.envelopeKey),
  };
}

type Reader = ReturnType<
  Parameters<typeof loadPreparedDocumentFrames>[0]["open"]
>;
type ReadAuthorization = Reader["readAuthorization"];
type FrameReader = Reader["readFrame"];

export function checkedArtifactReader(
  companyId: string,
  sample: CheckedDocumentArtifacts,
  readAuthorization: ReadAuthorization,
  readFrame: FrameReader,
  close: () => Promise<void>,
) {
  return loadPreparedDocumentFrames({
    processBytes: standardSigningProcessLimitBytes,
    open(scope, guard) {
      let disposed = false;
      const standard: Reader["standard"] =
        scope.mode === "sealed"
          ? undefined
          : {
              async readEnvelopeKey() {
                return sample.key();
              },
              async readVaultVersion(source) {
                const document = sample.sources[source.documentSlot - 1];
                requireFixture(document);
                return {
                  companyId,
                  documentId: document.documentId,
                  documentVersionId: document.documentVersionId,
                  bytes: document.byteLength,
                  sha256: sha256(document.bytes),
                };
              },
              async observeSource(pdf) {
                const digest = sha256(pdf);
                const source = sample.sources.find(
                  ({ bytes }) => sha256(bytes) === digest,
                );
                requireFixture(source);
                return {
                  bytes: pdf.length,
                  sha256: digest,
                  pages: source.pageCount,
                  pixels: source.pixels,
                };
              },
              async renderPreview(pdf, limits) {
                requireFixture(
                  sha256(pdf) ===
                    sha256(sample.pdfs[scope.selection.document.slot - 1]),
                );
                return {
                  pdfSha256: sha256(pdf),
                  frame: new Uint8Array(previewBytes(limits.pages)),
                };
              },
            };
      return {
        readAuthorization,
        readFrame,
        standard,
        stillCurrent: () => !disposed && !guard.signal.aborted,
        async dispose(): Promise<true> {
          disposed = true;
          await close();
          return true;
        },
      };
    },
  });
}

export function boundedFrameRead(
  frame: Parameters<FrameReader>[0],
  limit: Parameters<FrameReader>[1],
  substitute: boolean,
) {
  requireFixture(frame.frameBytes <= maxFrameBytes);
  // For the substitution case keep the selected metadata and take the other
  // document's normalized bytes. The decoder checks the selected size and digest.
  const bytes = substitute
    ? `(select s.frame from opencharter_private.signing_reviewed_pdfs as s
      where (s.company_id, s.envelope_id, s.review_revision_id, s.document_slot, s.artifact_purpose)
        = (p.company_id, p.envelope_id, p.review_revision_id, p.document_slot + 1, 'normalized-pdf'))`
    : "p.frame";
  return `
    select jsonb_build_object(
      'metadata', jsonb_build_object('companyId', p.company_id, 'envelopeId', p.envelope_id,
        'reviewRevisionId', p.review_revision_id, 'reviewRevisionNumber', p.review_revision_number,
        'purpose', p.purpose, 'mode', p.mode, 'documentSlot', p.document_slot,
        'documentId', p.document_id, 'documentVersionId', p.document_version_id,
        'artifactPurpose', p.artifact_purpose, 'resourceId', p.resource_id,
        'ciphertextVersionId', p.ciphertext_version_id, 'keyVersion', p.key_version,
        'sealedUploadId', p.sealed_upload_id, 'pageCount', d.page_count,
        'frameBytes', octet_length(p.frame), 'frameSha256', encode(p.frame_sha256, 'hex')),
      'encoded', replace(encode(case when octet_length(${bytes}) <= ${maxFrameBytes}
        then ${bytes} end, 'base64'), chr(10), ''))
    from opencharter_private.signing_reviewed_pdfs p
    join opencharter_private.signing_envelope_documents d using
      (company_id, envelope_id, review_revision_id, document_slot, document_id, document_version_id)
    where (p.company_id, p.envelope_id, p.review_revision_id, p.resource_id, p.ciphertext_version_id)
      = (${values(
        frame.companyId,
        frame.envelopeId,
        frame.reviewRevisionId,
        frame.resourceId,
        frame.ciphertextVersionId,
      )})
      and octet_length(p.frame) = ${frame.frameBytes}
      and 4 * ((octet_length(p.frame) + 2) / 3) = ${limit.base64Bytes};
  `;
}

export function expectedStandardOutput(
  sample: CheckedDocumentArtifacts,
  slot: number,
  preview: boolean,
) {
  return preview
    ? previewBytes(sample.sources[slot - 1].pageCount)
    : Buffer.from(sample.pdfs[slot - 1]);
}
