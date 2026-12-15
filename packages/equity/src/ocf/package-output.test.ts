import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { OCF_VALIDATION_LIMITS } from "./json-input.ts";
import {
  decodeOcfPackage,
  OCF_PACKAGE_LIMITS,
  type OcfPackageFileInput,
} from "./package-input.ts";
import { encodeOcfPackage } from "./package-output.ts";

const issuer = {
  object_type: "ISSUER",
  id: "fixture-issuer",
  legal_name: "Fictional Export Company",
  formation_date: "2024-02-29",
  country_of_formation: "US",
  comments: ["Example issuer"],
};
const metadata = {
  as_of: "2024-03-01",
  generated_at: "2024-03-01T10:10:11.123456+01:00",
  comments: ["First line\nSecond line", "Fictional 🐙", ""],
};
const holder = {
  object_type: "STAKEHOLDER",
  id: "fixture-z-holder",
  name: { legal_name: "Fictional Export Holder" },
  stakeholder_type: "INSTITUTION",
};
const otherHolder = { ...holder, id: "fixture-a-holder" };
const stockClass = {
  object_type: "STOCK_CLASS",
  id: "fixture-class",
  name: "Fictional Common",
  class_type: "COMMON",
  default_id_prefix: "FC-",
  initial_shares_authorized: "9007199254740993.00000",
  votes_per_share: "+1.000",
  seniority: "0",
};
const issuance = {
  object_type: "TX_STOCK_ISSUANCE",
  id: "fixture-issuance",
  security_id: "fixture-security",
  date: metadata.as_of,
  custom_id: "FC-01",
  stakeholder_id: holder.id,
  stock_class_id: stockClass.id,
  quantity: "9007199254740993.0000000001",
  share_price: { amount: "+1.2300", currency: "USD" },
  security_law_exemptions: [],
  stock_legend_ids: ["fixture-legend"],
};
const adjustment = {
  object_type: "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT",
  id: "fixture-adjustment",
  date: metadata.as_of,
  issuer_id: issuer.id,
  new_shares_authorized: "9007199254740993.0000000001",
};

function looseFile(
  name: string,
  fileType: string,
  items: unknown[],
  spacing = 2,
) {
  return {
    name,
    bytes: Buffer.from(
      JSON.stringify({ items, file_type: fileType }, null, spacing),
    ),
  };
}

function reference({ name, bytes }: OcfPackageFileInput) {
  return {
    filepath: name,
    md5: createHash("md5").update(bytes).digest("hex").toUpperCase(),
  };
}

function manifestFile(
  references: Record<string, ReturnType<typeof reference>[]>,
  company = issuer,
) {
  return {
    name: "Input.json",
    bytes: Buffer.from(
      JSON.stringify({
        ...metadata,
        file_type: "OCF_MANIFEST_FILE",
        ocf_version: "1.2.1",
        issuer: company,
        stock_plans_files: [],
        stock_legend_templates_files: [],
        stock_classes_files: [],
        vesting_terms_files: [],
        valuations_files: [],
        transactions_files: [],
        stakeholders_files: [],
        ...references,
      }),
    ),
  };
}

function encode(objects: readonly unknown[], fields = metadata) {
  const result = encodeOcfPackage(objects, fields);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

function decode(files: readonly OcfPackageFileInput[]) {
  const result = decodeOcfPackage(files);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

it("round-trips all nine official collections, preserving object and manifest values", () => {
  const plans = looseFile("Plan.json", "OCF_STOCK_PLANS_FILE", [
    {
      id: "fixture-plan",
      object_type: "STOCK_PLAN",
      plan_name: "Fictional plan",
      initial_shares_reserved: "20.00",
      stock_class_id: stockClass.id,
    },
  ]);
  const legends = looseFile("Legend.json", "OCF_STOCK_LEGEND_TEMPLATES_FILE", [
    {
      id: "fixture-legend",
      object_type: "STOCK_LEGEND_TEMPLATE",
      name: "Fictional legend",
      text: 'Quoted "legend".',
    },
  ]);
  const classes = looseFile("Class.json", "OCF_STOCK_CLASSES_FILE", [
    stockClass,
  ]);
  const terms = looseFile("Terms.json", "OCF_VESTING_TERMS_FILE", [
    {
      id: "fixture-terms",
      object_type: "VESTING_TERMS",
      statements: [
        {
          order: 1,
          percentage: "1.000",
          event_condition: { event_id: "fictional-event" },
        },
      ],
    },
  ]);
  const valuations = looseFile("Value.json", "OCF_VALUATIONS_FILE", [
    {
      id: "fixture-valuation",
      object_type: "VALUATION",
      price_per_share: { amount: "1.2300", currency: "USD" },
      effective_date: metadata.as_of,
      stock_class_id: stockClass.id,
      valuation_type: "409A",
    },
  ]);
  const transactions = looseFile("Tx.json", "OCF_TRANSACTIONS_FILE", [
    adjustment,
    issuance,
  ]);
  const first = looseFile("Z.json", "OCF_STAKEHOLDERS_FILE", [holder]);
  const second = looseFile("A.json", "OCF_STAKEHOLDERS_FILE", [otherHolder]);
  const financings = looseFile("Finance.json", "OCF_FINANCINGS_FILE", [
    {
      id: "fixture-financing",
      object_type: "FINANCING",
      name: "Fictional Seed",
      date: metadata.as_of,
      issuance_ids: [issuance.id],
    },
  ]);
  const documents = looseFile("Document.json", "OCF_DOCUMENTS_FILE", [
    {
      id: "fixture-document",
      object_type: "DOCUMENT",
      path: "./fictional/sample.pdf",
      md5: "0123456789abcdef0123456789abcdef",
    },
  ]);
  const manifest = {
    name: "Input.json",
    bytes: Buffer.from(
      JSON.stringify(
        {
          ...metadata,
          issuer,
          file_type: "OCF_MANIFEST_FILE",
          ocf_version: "1.2.1",
          stock_plans_files: [reference(plans)],
          stock_legend_templates_files: [reference(legends)],
          stock_classes_files: [reference(classes)],
          vesting_terms_files: [reference(terms)],
          valuations_files: [reference(valuations)],
          transactions_files: [reference(transactions)],
          stakeholders_files: [reference(first), reference(second)],
          financings_files: [reference(financings)],
          documents_files: [reference(documents)],
        },
        null,
        2,
      ),
    ),
  };
  const source = decode([
    second,
    first,
    transactions,
    terms,
    classes,
    legends,
    valuations,
    plans,
    financings,
    documents,
    manifest,
  ]);
  const { as_of, generated_at, comments } = source.manifest;
  const files = encode(source.objects, {
    as_of,
    generated_at,
    comments: comments!,
  });
  const roundTrip = decode(files);
  expect(roundTrip.objects).toEqual(source.objects);
  expect(roundTrip.manifest).toMatchObject({
    ...metadata,
    issuer,
    ocf_version: "1.2.1",
    file_type: "OCF_MANIFEST_FILE",
    stakeholders_files: [
      expect.objectContaining({ filepath: "stakeholders-1.json" }),
    ],
  });
  expect(files.map(({ name }) => name)).toEqual([
    "ocf-manifest.json",
    "stock-plans-1.json",
    "stock-legend-templates-1.json",
    "stock-classes-1.json",
    "vesting-terms-1.json",
    "valuations-1.json",
    "transactions-1.json",
    "stakeholders-1.json",
    "financings-1.json",
    "documents-1.json",
  ]);
  expect(roundTrip.importContext.package_sha256).not.toBe(
    source.importContext.package_sha256,
  );
  expect(encode(roundTrip.objects)).toEqual(files);
  expect(
    decodeOcfPackage(
      files.filter(({ name }) => name !== "stakeholders-1.json"),
    ),
  ).toMatchObject({
    ok: false,
    code: "missing_file",
  });
  const broken = files.map((file) =>
    file.name === "stakeholders-1.json"
      ? { ...file, bytes: Buffer.concat([file.bytes, Buffer.from("\n")]) }
      : file,
  );
  expect(decodeOcfPackage(broken)).toMatchObject({
    ok: false,
    code: "checksum_mismatch",
  });
});

it("normalizes key order and inter-collection interleaving while retaining item order", () => {
  const expected = encode([issuer, stockClass, holder, issuance, otherHolder]);
  const reorderedIssuance = {
    ...Object.fromEntries(Object.entries(issuance).reverse()),
    share_price: { currency: "USD", amount: "+1.2300" },
  };
  expect(
    encode([holder, reorderedIssuance, stockClass, otherHolder, issuer]),
  ).toEqual(expected);
  expect(
    encode([issuer, stockClass, otherHolder, issuance, holder]),
  ).not.toEqual(expected);
});

it("emits an issuer-only manifest with all seven required lists", () => {
  const result = encodeOcfPackage([issuer], {
    as_of: metadata.as_of,
    generated_at: metadata.generated_at,
  });
  if (!result.ok) throw new Error(result.message);
  const { manifest, files } = decode(result.value);
  expect(files).toEqual([]);
  expect(manifest).toEqual({
    issuer,
    file_type: "OCF_MANIFEST_FILE",
    ocf_version: "1.2.1",
    as_of: metadata.as_of,
    generated_at: metadata.generated_at,
    stock_plans_files: [],
    stock_legend_templates_files: [],
    stock_classes_files: [],
    vesting_terms_files: [],
    valuations_files: [],
    transactions_files: [],
    stakeholders_files: [],
  });
  expect(
    decode(encode([issuer], { ...metadata, comments: [] })).manifest.comments,
  ).toEqual([]);
});

it("splits a collection when its combined JSON exceeds per-file limits", () => {
  const holders = Array.from({ length: 1_001 }, (_, index) => ({
    ...holder,
    id: `fixture-holder-${index}`,
    comments: Array<string>(100).fill(""),
  }));
  const files = encode([issuer, ...holders]);
  expect(files.map(({ name }) => name)).toEqual([
    "ocf-manifest.json",
    "stakeholders-1.json",
    "stakeholders-2.json",
  ]);
  expect(decode(files).objects).toEqual([issuer, ...holders]);
});

it("packs unevenly sized items into the longest fitting runs under the file count limit", () => {
  const comments = Array<string>(OCF_VALIDATION_LIMITS.arrayLength).fill("");
  const dataFiles = Array.from({ length: 16 }, (_, block) => {
    // Each block has 11 large items, so midpoint splitting turns every block
    // of 64 into four files. The original runs avoid the node limit in two files.
    const items = Array.from({ length: 64 }, (_, index) => ({
      ...holder,
      id: `fixture-holder-${block}-${index}`,
      ...(index < 11 ? { comments } : {}),
    }));
    return [items.slice(0, 5), items.slice(5)].map((items, index) =>
      looseFile(`holders-${block}-${index}`, "OCF_STAKEHOLDERS_FILE", items, 0),
    );
  }).flat();
  const manifest = manifestFile({
    stakeholders_files: dataFiles.map(reference),
  });
  const source = decode([manifest, ...dataFiles]);
  const roundTrip = decode(encode(source.objects));
  expect(roundTrip.files).toHaveLength(20);
  expect(
    roundTrip.files.slice(0, 2).map(({ value }) => value.items.length),
  ).toEqual([9, 62]);
  expect(roundTrip.objects).toEqual(source.objects);
}, 30_000);

it("uses deterministic compact names at the inclusive manifest text limit", () => {
  const classFile = looseFile("c", "OCF_STOCK_CLASSES_FILE", [stockClass]);
  const holderFile = looseFile("s", "OCF_STAKEHOLDERS_FILE", [holder]);
  const references = {
    stock_classes_files: [reference(classFile)],
    stakeholders_files: [reference(holderFile)],
  };
  const dataFiles = [classFile, holderFile];
  const company = { ...issuer, comments: [] as string[] };
  const emptyManifest = manifestFile(references, company);
  let used = 0;
  JSON.parse(emptyManifest.bytes.toString(), function (key, value: unknown) {
    if (!Array.isArray(this)) used += key.length;
    if (typeof value === "string") used += value.length;
    return value;
  });
  const { textLength, stringLength } = OCF_VALIDATION_LIMITS;
  const remaining = textLength - used;
  company.comments = Array<string>(Math.floor(remaining / stringLength)).fill(
    "x".repeat(stringLength),
  );
  company.comments.push("x".repeat(remaining % stringLength));

  const source = decode([manifestFile(references, company), ...dataFiles]);
  company.comments.push("x");
  expect(
    decodeOcfPackage([manifestFile(references, company), ...dataFiles]),
  ).toMatchObject({
    ok: false,
    code: "input_limit",
  });
  const files = encode(source.objects);
  expect(files.map(({ name }) => name)).toEqual([
    "ocf-manifest.json",
    "0",
    "1",
  ]);
  const roundTrip = decode(files);
  expect(roundTrip.objects).toEqual(source.objects);
  expect(roundTrip.manifest).toMatchObject(metadata);
  expect(encode(roundTrip.objects)).toEqual(files);
}, 30_000);

it("exports only the authorized caller's projection of synthetic storage rows", () => {
  const rows = [
    { company_id: "fixture-local", payload: issuer },
    { company_id: "fixture-local", payload: holder },
    {
      company_id: "fixture-foreign",
      payload: { ...issuer, id: "foreign-issuer" },
    },
    {
      company_id: "fixture-foreign",
      payload: { ...holder, comments: ["Foreign fixture"] },
    },
  ];
  const scoped = rows.filter(
    ({ company_id }) => company_id === "fixture-local",
  );
  const files = encode(scoped.map(({ payload }) => payload));
  expect(decode(files).objects).toEqual([issuer, holder]);
  expect(encodeOcfPackage(scoped, metadata)).toMatchObject({
    ok: false,
    code: "unknown_object_type",
  });
});

it.each([
  { objects: [holder], code: "issuer_count" },
  {
    objects: [issuer, { ...issuer, id: "fixture-extra-issuer" }],
    code: "issuer_count",
  },
  { objects: [issuer, holder, holder], code: "duplicate_id" },
  {
    objects: [issuer, { ...adjustment, issuer_id: issuer.id.toUpperCase() }],
    code: "issuer_mismatch",
  },
  {
    objects: [
      issuer,
      {
        id: adjustment.id,
        date: adjustment.date,
        object_type: adjustment.object_type,
        new_shares_authorized: adjustment.new_shares_authorized,
      },
    ],
    code: "invalid_schema",
  },
  {
    objects: [issuer, { ...adjustment, issuer_id: undefined }],
    code: "unsafe_input",
  },
  { objects: [issuer, { ...issuance, quantity: 1 }], code: "invalid_schema" },
  {
    objects: [issuer, { ...issuance, quantity: 9007199254740992 }],
    code: "unsafe_input",
  },
  { objects: Array(OCF_PACKAGE_LIMITS.objects + 1), code: "input_limit" },
])(
  "rejects $code with a fixed diagnostic and no files",
  ({ objects, code }) => {
    const result = encodeOcfPackage(objects, metadata);
    expect(result).toEqual({ ok: false, code, message: expect.any(String) });
    expect(JSON.stringify(result)).not.toContain("fixture");
  },
);

it("rejects invalid manifest dates and avoids invoking accessors", () => {
  expect(
    encodeOcfPackage([issuer], { ...metadata, as_of: "2024-02-31" }),
  ).toMatchObject({
    ok: false,
    code: "invalid_schema",
  });
  const objects = Object.defineProperty([], "0", {
    get: () => {
      throw new Error("Fixture getter invoked");
    },
  });
  expect(encodeOcfPackage(objects, metadata)).toMatchObject({
    ok: false,
    code: "invalid_collection",
  });
});
