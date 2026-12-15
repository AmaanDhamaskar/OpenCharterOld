import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decodeOcfJsonBytes,
  decodeProposalJsonBytes,
  OCF_JSON_MAX_BYTES,
  PROPOSAL_JSON_MAX_BYTES,
} from "./json-bytes.ts";
import { OCF_VALIDATION_LIMITS as fileLimits } from "./json-input.ts";
import { decodeOcfPackage } from "./package-input.ts";
import { computeProposalIdentity } from "./proposal-identity.ts";

const decode = (source: string) => decodeProposalJsonBytes(Buffer.from(source));

const limit = {
  ok: false,
  code: "input_limit",
  message: "Equity response exceeds an input limit.",
};
const unsafe = {
  ok: false,
  code: "unsafe_input",
  message: "Equity response contains an unsupported key or value.",
};

function importedProposal(
  comments: string[],
  fileCount: number,
  notes: string[],
) {
  const files = Array.from({ length: fileCount }, (_, file) => ({
    name: `stakeholders-${file}.json`,
    bytes: Buffer.from(
      JSON.stringify({
        file_type: "OCF_STAKEHOLDERS_FILE",
        items: Array.from(
          { length: Math.ceil(comments.length / 10_000) },
          (_, item) => ({
            id: `stakeholder-${file}-${item}`,
            object_type: "STAKEHOLDER",
            stakeholder_type: "INSTITUTION",
            name: { legal_name: "Fictional Holder" },
            comments: comments.slice(item * 10_000, (item + 1) * 10_000),
          }),
        ),
      }),
    ),
  }));
  const packed = decodeOcfPackage([
    ...files,
    {
      name: "manifest.json",
      bytes: Buffer.from(
        JSON.stringify({
          file_type: "OCF_MANIFEST_FILE",
          ocf_version: "1.2.1",
          issuer: {
            object_type: "ISSUER",
            id: "issuer-fixture",
            legal_name: "Fictional Issuer",
            country_of_formation: "US",
            formation_date: "2024-01-01",
          },
          as_of: "2024-06-01",
          generated_at: "2024-06-01T00:00:00Z",
          stock_plans_files: [],
          stock_legend_templates_files: [],
          stock_classes_files: [],
          vesting_terms_files: [],
          valuations_files: [],
          transactions_files: [],
          stakeholders_files: files.map(({ name, bytes }) => ({
            filepath: name,
            md5: createHash("md5").update(bytes).digest("hex").toUpperCase(),
          })),
          comments: notes,
        }),
      ),
    },
  ]);
  if (!packed.ok) throw new Error(packed.message);

  const { objects, importContext } = packed.value;
  const identity = {
    companyId: "10000000-0000-4000-8000-000000000001",
    requestId: "20000000-0000-4000-8000-000000000001",
    submissionId: "30000000-0000-4000-8000-000000000001",
    actorId: "40000000-0000-4000-8000-000000000001",
    membershipId: "50000000-0000-4000-8000-000000000001",
    membershipUpdatedAt: "2024-06-01T00:00:00.000001Z",
    proposedAt: "2024-06-01T00:00:00.000002Z",
    intent: "import_ocf" as const,
    expectedRevision: "9007199254740993",
    objects,
    evidence: [],
    importContext,
  };
  const digests = computeProposalIdentity(identity);
  if (!digests.ok) throw new Error(digests.message);
  return {
    company_id: identity.companyId,
    request_id: identity.requestId,
    submission_id: identity.submissionId,
    proposed_by: identity.actorId,
    proposer_membership_id: identity.membershipId,
    proposer_membership_updated_at: identity.membershipUpdatedAt,
    proposed_at: identity.proposedAt,
    intent: identity.intent,
    source: "external",
    expected_revision: identity.expectedRevision,
    batch_size: objects.length,
    batch_sha256: digests.value.batchSha256,
    review_sha256: digests.value.reviewSha256,
    objects,
    evidence: [],
    evidence_count: 0,
    import_context: importContext,
    actor_id: identity.actorId,
    membership_id: identity.membershipId,
    membership_updated_at: identity.membershipUpdatedAt,
  };
}

describe("Equity proposal response bytes", () => {
  it("accepts a validated multi-file proposal above the OCF file byte cap", () => {
    const comments = Array<string>(170).fill(
      "a".repeat(fileLimits.stringLength),
    );
    const notes = Array<string>(4).fill("b".repeat(16_000));
    const source = JSON.stringify(importedProposal(comments, 3, notes));
    const bytes = Buffer.from(source);
    expect(bytes.length).toBeGreaterThan(OCF_JSON_MAX_BYTES);
    expect(decodeOcfJsonBytes(bytes)).toMatchObject({ code: "input_limit" });
    const result = decodeProposalJsonBytes(bytes);
    expect(result.ok && JSON.stringify(result.value) === source).toBe(true);
  });

  it.each([
    ["node", Array<string>(51_000).fill("")],
    ["text", Array<string>(140).fill("a".repeat(fileLimits.stringLength))],
  ] as const)(
    "combines separate files above the per-file %s budget",
    (_, comments) => {
      const source = JSON.stringify(importedProposal(comments, 2, []));
      const bytes = Buffer.from(source);
      expect(bytes.length).toBeLessThan(OCF_JSON_MAX_BYTES);
      expect(decodeOcfJsonBytes(bytes)).toMatchObject({ code: "input_limit" });
      const result = decodeProposalJsonBytes(bytes);
      expect(result.ok && JSON.stringify(result.value) === source).toBe(true);
    },
  );

  it("preserves decoded escaped fields, exact integers, decimal text and timestamps", () => {
    expect(
      decode(
        String.raw`{"\u006fbjects":[{"quantity":"9007199254740993.0100","comments":["\uD83D\uDE80","\\u0000","__proto__"]}],"batch_size":90071992547409910e-1,"proposed_at":"2024-06-01T00:00:00.000001Z"}`,
      ),
    ).toEqual({
      ok: true,
      value: {
        objects: [
          {
            quantity: "9007199254740993.0100",
            comments: ["🚀", String.raw`\u0000`, "__proto__"],
          },
        ],
        batch_size: Number.MAX_SAFE_INTEGER,
        proposed_at: "2024-06-01T00:00:00.000001Z",
      },
    });
  });

  it.each([
    String.raw`{"objects":[],"\u006fbjects":[]}`,
    String.raw`{"evidence":[{"🚀":1,"\uD83D\uDE80":2}]}`,
    String.raw`{"approval":{"actor_id":"a","actor_id":"b"}}`,
  ])("denies decoded duplicate fields %#", (source) => {
    expect(decode(source)).toEqual({
      ok: false,
      code: "duplicate_key",
      message: "Equity response contains a duplicate object key.",
    });
  });

  it.each([
    String.raw`{"objects":[{"\u005f_proto__":0}]}`,
    String.raw`{"evidence":[{"\u0024ref":0}]}`,
    String.raw`{"\ud800":0}`,
    String.raw`{"import_context":{"comments":["\u0000"]}}`,
    String.raw`{"import_context":{"comments":["\ud800x\udc00"]}}`,
    '{"batch_size":9007199254740992}',
    '{"batch_size":9007199254740990.9}',
    '{"batch_size":1.00000000000000001}',
    '{"batch_size":1e-400}',
    '{"batch_size":-0e50}',
    `{"batch_size":1e${"9".repeat(100_000)}}`,
  ])("denies unsafe decoded text and number tokens %#", (source) => {
    expect(decode(source)).toEqual(unsafe);
  });

  it("requires one strict UTF-8 JSON value in a non-shared view", () => {
    for (const source of [
      "\ufeff{}",
      "{} {}",
      '{"objects":[',
      String.raw`{"\u01"}`,
    ]) {
      expect(decode(source)).toEqual({
        ok: false,
        code: "invalid_json",
        message: "Equity response must contain one valid JSON value.",
      });
    }
    expect(decodeProposalJsonBytes(Uint8Array.of(0x22, 0xf0, 0x9f))).toEqual({
      ok: false,
      code: "invalid_utf8",
      message: "Equity response must contain valid UTF-8.",
    });
    expect(
      decodeProposalJsonBytes(new Uint8Array(new SharedArrayBuffer(4))),
    ).toEqual(unsafe);
  });

  it("bounds actual response bytes before decoding", () => {
    expect(PROPOSAL_JSON_MAX_BYTES).toBe(10_616_832);
    const view = Buffer.alloc(PROPOSAL_JSON_MAX_BYTES + 1, " ");
    view.write("{}", view.length - 2);
    expect(decodeProposalJsonBytes(view.subarray(1))).toEqual({
      ok: true,
      value: {},
    });
    view[0] = 0xff;
    expect(decodeProposalJsonBytes(view)).toEqual(limit);
  });

  it("bounds depth, per-container width and decoded string length", () => {
    const nested = (depth: number) =>
      "[".repeat(depth) + "0" + "]".repeat(depth);
    expect(decode(`{"objects":[${nested(40)}]}`).ok).toBe(true);
    expect(decode(`{"objects":[${nested(41)}]}`)).toEqual(limit);
    expect(decode(nested(100_000))).toEqual(limit);

    const array = "0,".repeat(9_999) + "0";
    expect(decode(`[${array}]`).ok).toBe(true);
    expect(decode(`[${array},0]`)).toEqual(limit);
    const fields = Array.from({ length: 128 }, (_, i) => `"k${i}":0`).join(",");
    expect(decode(`{${fields}}`).ok).toBe(true);
    expect(decode(`{${fields},"extra":0}`)).toEqual(limit);

    const string = "🚀".repeat(8_192);
    expect(decode(`"${string}"`).ok).toBe(true);
    expect(decode(`"${string}a"`)).toEqual(limit);
    const key = String.raw`\u0061`.repeat(16_384);
    expect(decode(`{"${key}":0}`).ok).toBe(true);
    expect(decode(`{"${key}a":0}`)).toEqual(limit);
  });

  it("bounds total values across containers before parsing the response", () => {
    const full = `[${"0,".repeat(9_999)}0],`;
    const tail = "0,".repeat(4_400_000 - 439 * 10_001 - 3) + "0";
    const start = `[${full.repeat(439)}[${tail}`;
    expect(decode(`${start}]]`).ok).toBe(true);
    expect(decode(`${start},0]]`)).toEqual(limit);
  });
});
