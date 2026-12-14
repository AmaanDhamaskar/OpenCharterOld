import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { validateOcfObject } from "../validation.ts";
import { decodeOcfJsonBytes } from "./json-bytes.ts";
import { OCF_VALIDATION_LIMITS, type OcfJsonObject } from "./json-input.ts";
import { decodeOcfPackage } from "./package-input.ts";
import {
  computeProposalIdentity,
  verifyProposalIdentity,
  type ProposalIdentityInput,
} from "./proposal-identity.ts";
import answers from "./proposal-identity.vectors.json";

const issuance = {
  id: "issuance",
  object_type: "TX_STOCK_ISSUANCE",
  date: "2026-12-14",
  security_id: "security",
  custom_id: "certificate",
  stakeholder_id: "holder",
  stock_class_id: "common",
  share_price: { amount: "1.2300", currency: "USD" },
  quantity: "9007199254740993.1250",
  stock_legend_ids: [],
  security_law_exemptions: [],
  comments: [
    'Quote " slash / backslash \\ newline\n\t\r\b\f\u001f',
    "é e\u0301 😀\u2028\u2029",
  ],
};
const holder = {
  id: "holder",
  object_type: "STAKEHOLDER",
  stakeholder_type: "INSTITUTION",
  name: { legal_name: "Synthetic Holder" },
};
const issuer = {
  id: "issuer",
  object_type: "ISSUER",
  legal_name: "Synthetic Issuer",
  formation_date: "2020-01-01",
  country_of_formation: "US",
  country_subdivision_of_formation: "DE",
};
const instrument = {
  transaction_id: "issuance",
  kind: "instrument",
  document_id: "60000000-0000-4000-8000-000000000001",
  document_version_id: "70000000-0000-4000-8000-000000000001",
};
const consent = {
  kind: "consent",
  document_id: "60000000-0000-4000-8000-000000000002",
  transaction_id: "issuance",
  document_version_id: "70000000-0000-4000-8000-000000000002",
};
const native: ProposalIdentityInput = {
  companyId: "10000000-0000-4000-8000-000000000001",
  requestId: "20000000-0000-4000-8000-000000000001",
  submissionId: "30000000-0000-4000-8000-000000000001",
  actorId: "40000000-0000-4000-8000-000000000001",
  membershipId: "50000000-0000-4000-8000-000000000001",
  membershipUpdatedAt: "2024-02-29T23:59:59.000007+05:30",
  proposedAt: "2026-12-14T01:02:03.456789Z",
  intent: "post_native",
  expectedRevision: "9007199254740993",
  objects: [issuance, holder],
  evidence: [instrument, consent],
  importContext: null,
};
const importContext = {
  ocf_version: "1.2.1",
  issuer_id: "issuer",
  package_sha256: "ab".repeat(32),
  as_of: "2026-12-14",
  generated_at: "2026-12-14T06:07:08.9000+00:00",
};
const imported: ProposalIdentityInput = {
  ...native,
  intent: "import_ocf",
  objects: [issuer, ...native.objects],
  importContext: { ...importContext, comments: ["First", "Second"] },
};
const mismatch = {
  ok: false,
  code: "identity_mismatch",
  message: "Equity proposal identity did not match.",
};
const unsafe = {
  ok: false,
  code: "unsafe_input",
  message: "Equity proposal identity contains an unsupported value.",
};
const limit = {
  ok: false,
  code: "input_limit",
  message: "Equity proposal identity exceeds an input limit.",
};

describe("PostgreSQL proposal identities", () => {
  it("matches independent native and import identities for decoded, valid OCF objects", () => {
    for (const [label, input] of [
      ["native", native],
      ["import", imported],
    ] as const) {
      const decoded = decodeOcfJsonBytes(
        Buffer.from(JSON.stringify(input.objects)),
      );
      expect(decoded.ok).toBe(true);
      if (!decoded.ok || !Array.isArray(decoded.value))
        throw new Error("Expected synthetic objects");
      const objects = decoded.value.map((value) => {
        const object = validateOcfObject(value);
        if (!object.ok) throw new Error(object.message);
        return object.value;
      });
      expect(
        verifyProposalIdentity({ ...input, objects }, answers[label]),
      ).toEqual({
        ok: true,
        value: answers[label],
      });
    }
  });

  it("verifies a native batch at the OCF text limit", () => {
    const fullComment = "x".repeat(OCF_VALIDATION_LIMITS.stringLength);
    // Keys and other string values use 328 UTF-16 units of the batch budget.
    const comments = [
      ...Array<string>(255).fill(fullComment),
      "x".repeat(16_056),
    ];
    const nativeBytes = (items: string[]) =>
      Buffer.from(JSON.stringify([{ ...issuance, comments: items }, holder]));
    const decoded = decodeOcfJsonBytes(nativeBytes(comments));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok || !Array.isArray(decoded.value))
      throw new Error("Expected synthetic native batch");
    const objects = decoded.value.map((value) => {
      const object = validateOcfObject(value);
      if (!object.ok) throw new Error(object.message);
      return object.value;
    });
    expect(decodeOcfJsonBytes(nativeBytes([...comments, "x"]))).toMatchObject({
      ok: false,
      code: "input_limit",
    });
    expect(
      verifyProposalIdentity(
        { ...native, objects, evidence: [] },
        answers.native_text_limit,
      ),
    ).toEqual({ ok: true, value: answers.native_text_limit });
  });

  it("verifies an import whose ordered objects span two independently validated data files", () => {
    const comments = Array<string>(150).fill(
      "x".repeat(OCF_VALIDATION_LIMITS.stringLength),
    );
    const file = (name: string, value: unknown) => ({
      name,
      bytes: Buffer.from(JSON.stringify(value)),
    });
    const transactions = file("transactions.json", {
      file_type: "OCF_TRANSACTIONS_FILE",
      items: [{ ...issuance, comments }],
    });
    const stakeholders = file("stakeholders.json", {
      file_type: "OCF_STAKEHOLDERS_FILE",
      items: [{ ...holder, comments }],
    });
    const reference = ({ name, bytes }: typeof transactions) => ({
      filepath: name,
      md5: createHash("md5").update(bytes).digest("hex").toUpperCase(),
    });
    const manifest = file("manifest.json", {
      file_type: "OCF_MANIFEST_FILE",
      ocf_version: "1.2.1",
      issuer,
      as_of: importContext.as_of,
      generated_at: importContext.generated_at,
      stock_plans_files: [],
      stock_legend_templates_files: [],
      stock_classes_files: [],
      vesting_terms_files: [],
      valuations_files: [],
      transactions_files: [reference(transactions)],
      stakeholders_files: [reference(stakeholders)],
    });
    const decoded = decodeOcfPackage([manifest, stakeholders, transactions]);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.message);
    expect(
      verifyProposalIdentity(
        {
          ...imported,
          objects: decoded.value.objects,
          importContext: decoded.value.importContext,
          evidence: [],
        },
        answers.multi_file_import,
      ),
    ).toEqual({ ok: true, value: answers.multi_file_import });
  });

  it("ignores object key insertion order and accepts equivalent exact instants", () => {
    const { share_price, id, ...rest } = issuance;
    const reordered = {
      share_price: {
        currency: share_price.currency,
        amount: share_price.amount,
      },
      ...rest,
      id,
    };
    expect(
      computeProposalIdentity({
        ...native,
        objects: [reordered, holder],
        membershipUpdatedAt: "2024-02-29T18:29:59.000007Z",
        proposedAt: "2026-12-13T21:32:03.456789-03:30",
      }),
    ).toEqual({ ok: true, value: answers.native });
  });

  const nativeChanges = {
    company: { companyId: "10000000-0000-4000-8000-000000000002" },
    request: { requestId: "20000000-0000-4000-8000-000000000002" },
    submission: { submissionId: "30000000-0000-4000-8000-000000000002" },
    actor: { actorId: "40000000-0000-4000-8000-000000000002" },
    membership: { membershipId: "50000000-0000-4000-8000-000000000002" },
    grant_time: { membershipUpdatedAt: "2024-02-29T23:59:59.000008+05:30" },
    proposal_time: { proposedAt: "2026-12-14T01:02:03.45679+00:00" },
    negative_epoch: { membershipUpdatedAt: "1969-12-31T23:59:59.999999Z" },
    whole_epoch: {
      membershipUpdatedAt: "1970-01-01T00:00:00Z",
      expectedRevision: "0",
    },
    revision: { expectedRevision: "9223372036854775806" },
    object_order: { objects: [holder, issuance] },
    decimal: {
      objects: [
        {
          ...issuance,
          share_price: { ...issuance.share_price, amount: "1.23" },
        },
        holder,
      ],
    },
    evidence: {
      evidence: [
        {
          ...instrument,
          document_version_id: "70000000-0000-4000-8000-000000000003",
        },
        consent,
      ],
    },
    evidence_order: { evidence: [consent, instrument] },
    no_evidence: { evidence: [] },
  } satisfies Partial<
    Record<keyof typeof answers, Partial<ProposalIdentityInput>>
  >;

  for (const label of Object.keys(
    nativeChanges,
  ) as (keyof typeof nativeChanges)[]) {
    it(`binds the changed ${label} to the exact SQL digest`, () => {
      const input = { ...native, ...nativeChanges[label] };
      expect(computeProposalIdentity(input)).toEqual({
        ok: true,
        value: answers[label],
      });
      expect(verifyProposalIdentity(input, answers.native)).toEqual(mismatch);
    });
  }

  it("binds intent even when the ordered objects are identical", () => {
    const input = { ...native, objects: imported.objects };
    expect(
      verifyProposalIdentity(input, answers.native_import_objects),
    ).toEqual({
      ok: true,
      value: answers.native_import_objects,
    });
    expect(
      verifyProposalIdentity(input, {
        ...answers.native_import_objects,
        batchSha256: answers.import.batchSha256,
      }),
    ).toEqual(mismatch);
    expect(computeProposalIdentity({ ...input, intent: "import_ocf" })).toEqual(
      unsafe,
    );
  });

  it("binds import metadata and preserves the absence of optional comments", () => {
    for (const [label, context] of [
      ["no_comments", importContext],
      [
        "import_context",
        { ...imported.importContext, package_sha256: "ac".repeat(32) },
      ],
    ] as const) {
      const input = { ...imported, importContext: context };
      expect(verifyProposalIdentity(input, answers[label])).toEqual({
        ok: true,
        value: answers[label],
      });
      expect(verifyProposalIdentity(input, answers.import)).toEqual(mismatch);
    }
    expect(
      verifyProposalIdentity(imported, {
        ...answers.import,
        reviewSha256: answers.no_comments.reviewSha256,
      }),
    ).toEqual(mismatch);
  });

  it("orders non-schema JSONB probe keys by their unescaped UTF-8 bytes", () => {
    const probe = Object.assign(Object.create(null) as OcfJsonObject, {
      "": null,
      "10": true,
      "2": -Number.MAX_SAFE_INTEGER,
      "01": Number.MAX_SAFE_INTEGER,
      é: false,
      aa: [],
      z: {},
      "𐀀": 1,
      "\ue000": 2,
      "a\n": 3,
    });
    expect(
      computeProposalIdentity({
        ...native,
        objects: [...native.objects, probe],
      }),
    ).toEqual({
      ok: true,
      value: answers.jsonb_keys,
    });
  });

  it("fails verification when an original PostgreSQL numeric scale was lost in decoding", () => {
    const decoded = decodeOcfJsonBytes(Buffer.from('{"value":2.0}'));
    expect(decoded).toEqual({ ok: true, value: { value: 2 } });
    const input = { ...native, objects: [...native.objects, { value: 2 }] };
    expect(verifyProposalIdentity(input, answers.plain_integer)).toEqual({
      ok: true,
      value: answers.plain_integer,
    });
    expect(verifyProposalIdentity(input, answers.scaled_integer)).toEqual(
      mismatch,
    );
  });
});

describe("proposal identity denials", () => {
  it.each([
    { companyId: "10000000-0000-4000-8000-00000000000A" },
    { expectedRevision: 9007199254740992 },
    { expectedRevision: "-1" },
    { expectedRevision: "01" },
    { expectedRevision: "1\n" },
    { expectedRevision: "1.0" },
    { expectedRevision: "9223372036854775807" },
    { membershipUpdatedAt: "2023-02-29T23:59:59.000007Z" },
    { membershipUpdatedAt: "2026-12-14T24:00:00Z" },
    { membershipUpdatedAt: "2026-12-14T01:02:03.1234567Z" },
    { membershipUpdatedAt: "2026-12-14T01:02:03.123456+05:60" },
    { membershipUpdatedAt: "2026-12-14T01:02:03" },
    { membershipUpdatedAt: "infinity" },
    { objects: [] },
    { objects: ["ignored"] },
    { evidence: [null] },
    { importContext },
    { intent: "discard" },
  ])(
    "rejects invalid metadata or framing without returning content",
    (changes) => {
      expect(
        computeProposalIdentity({
          ...native,
          ...changes,
        } as ProposalIdentityInput),
      ).toEqual(unsafe);
    },
  );

  it.each([1.5, -0, Number.MAX_SAFE_INTEGER + 1, "x\0", "\ud800", 1n])(
    "rejects unsupported JSON values",
    (value) => {
      const probe = { value } as OcfJsonObject;
      expect(computeProposalIdentity({ ...native, objects: [probe] })).toEqual(
        unsafe,
      );
    },
  );

  it("rejects unsafe members without invoking their getters", () => {
    const getter = vi.fn(() => "synthetic");
    const probe = Object.defineProperty({}, "comments", {
      get: getter,
      enumerable: true,
    });
    expect(computeProposalIdentity({ ...native, objects: [probe] })).toEqual(
      unsafe,
    );
    expect(getter).not.toHaveBeenCalled();
    expect(
      computeProposalIdentity({ ...native, objects: [{ $schema: "ignored" }] }),
    ).toEqual(unsafe);

    const envelope = Object.defineProperty({ ...native }, "objects", {
      get: getter,
    });
    const objects = Object.defineProperty([issuance], 0, { get: getter });
    expect(computeProposalIdentity(envelope)).toEqual(unsafe);
    expect(computeProposalIdentity({ ...native, objects })).toEqual(unsafe);
    expect(computeProposalIdentity({ ...native, evidence: [probe] })).toEqual(
      unsafe,
    );
    expect(
      computeProposalIdentity({ ...imported, importContext: probe }),
    ).toEqual(unsafe);
    expect(getter).not.toHaveBeenCalled();
  });

  it("requires two independently supplied canonical hex digests", () => {
    expect(
      verifyProposalIdentity(native, {
        ...answers.native,
        batchSha256: "0".repeat(63),
      }),
    ).toEqual(unsafe);
    expect(
      verifyProposalIdentity(native, {
        ...answers.native,
        reviewSha256: answers.native.reviewSha256.toUpperCase(),
      }),
    ).toEqual(unsafe);
  });

  it("enforces OCF and JSONB storage budgets", () => {
    const heavy = { data: "é".repeat(16_384) };
    const escaped = { data: "\u001f".repeat(16_384) };
    expect(
      computeProposalIdentity({
        ...native,
        objects: Array<OcfJsonObject>(4_097).fill({}),
      }),
    ).toEqual(limit);
    expect(
      computeProposalIdentity({
        ...native,
        evidence: Array<OcfJsonObject>(8_193).fill({}),
      }),
    ).toEqual(limit);
    expect(
      computeProposalIdentity({
        ...native,
        objects: Array<OcfJsonObject>(86).fill(escaped),
      }),
    ).toEqual(limit);
    expect(
      computeProposalIdentity({
        ...native,
        evidence: Array<OcfJsonObject>(64).fill(heavy),
      }),
    ).toEqual(limit);
    expect(
      computeProposalIdentity({
        ...imported,
        importContext: { comments: [heavy, heavy] },
      }),
    ).toEqual(limit);
    expect(
      computeProposalIdentity({
        ...native,
        objects: [{ description: "x".repeat(16_385) }],
      }),
    ).toEqual(limit);
    expect(
      computeProposalIdentity({
        ...native,
        objects: [{ comments: Array<string>(256).fill("x".repeat(16_384)) }],
      }),
    ).toEqual(limit);
  });
});
