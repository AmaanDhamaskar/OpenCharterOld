import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import {
  decodeOcfPackage,
  OCF_PACKAGE_LIMITS as limits,
  type OcfPackage,
  type OcfPackageFileInput,
} from "./package-input.ts";

const issuer = {
  object_type: "ISSUER",
  id: "issuer-sample",
  legal_name: "Fictional Cap Table Inc.",
  formation_date: "2024-02-29",
  country_of_formation: "US",
};
const manifest = {
  file_type: "OCF_MANIFEST_FILE",
  ocf_version: "1.2.1",
  issuer,
  as_of: "2024-03-01",
  generated_at: "2024-03-01T10:10:11.123456+01:00",
  stock_plans_files: [],
  stock_legend_templates_files: [],
  stock_classes_files: [],
  vesting_terms_files: [],
  valuations_files: [],
  transactions_files: [],
  stakeholders_files: [],
};

const holder = {
  object_type: "STAKEHOLDER",
  id: "holder-sample",
  name: { legal_name: "Fictional Sample Holdings" },
  stakeholder_type: "INSTITUTION",
};

const issuerAdjustment = {
  object_type: "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT",
  id: "issuer-adjustment-sample",
  date: manifest.as_of,
  issuer_id: issuer.id,
  new_shares_authorized: "1000.00",
};

function file(name: string, value: unknown): OcfPackageFileInput {
  return { name, bytes: Buffer.from(JSON.stringify(value)) };
}

function manifestFile(fields = {}) {
  return file("sample.ocf.json", { ...manifest, ...fields });
}

function reference(input: OcfPackageFileInput) {
  return {
    filepath: input.name,
    md5: createHash("md5").update(input.bytes).digest("hex").toUpperCase(),
  };
}

function stakeholders(name: string, items: readonly unknown[] = [holder]) {
  return file(name, { file_type: "OCF_STAKEHOLDERS_FILE", items });
}

function decode(inputs: OcfPackageFileInput[]): OcfPackage {
  const result = decodeOcfPackage(inputs);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

function expectFailure(inputs: OcfPackageFileInput[], code: string) {
  const result = decodeOcfPackage(inputs);
  expect(result).toMatchObject({
    ok: false,
    code,
    message: expect.any(String),
  });
  expect(result).not.toHaveProperty("value");
}

it("preserves the issuer, complete files, collection order, item order, and exact decimal strings", () => {
  const stockClass = {
    id: "class-sample",
    object_type: "STOCK_CLASS",
    name: "Sample Common",
    class_type: "COMMON",
    default_id_prefix: "SM-",
    initial_shares_authorized: "9007199254740993.00000",
    votes_per_share: "+1.000",
    seniority: "0",
  };
  const transaction = {
    object_type: "TX_STOCK_ISSUANCE",
    id: "issue-sample",
    security_id: "security-sample",
    date: "2024-03-01",
    custom_id: "SM-01",
    stakeholder_id: holder.id,
    stock_class_id: stockClass.id,
    quantity: "9007199254740993.0000000001",
    share_price: { amount: "+1.2300", currency: "USD" },
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
  const document = {
    id: "document-sample",
    object_type: "DOCUMENT",
    path: "./acceptance_records/sample.pdf",
    md5: "0123456789abcdef0123456789abcdef",
  };
  const issuanceHolder = { ...holder, id: "holder-2" };
  const lastHolder = { ...holder, id: "holder-3" };
  const childFiles = [
    [
      "stock_plans_files",
      "STOCK_PLANS",
      {
        id: "plan-sample",
        object_type: "STOCK_PLAN",
        plan_name: "Sample plan",
        initial_shares_reserved: "20.00",
        stock_class_id: stockClass.id,
      },
    ],
    [
      "stock_legend_templates_files",
      "STOCK_LEGEND_TEMPLATES",
      {
        id: "legend-sample",
        object_type: "STOCK_LEGEND_TEMPLATE",
        name: "Sample legend",
        text: 'Quoted "legend".',
      },
    ],
    ["stock_classes_files", "STOCK_CLASSES", stockClass],
    [
      "vesting_terms_files",
      "VESTING_TERMS",
      {
        id: "terms-sample",
        object_type: "VESTING_TERMS",
        statements: [
          {
            order: 1,
            percentage: "1.000",
            event_condition: { event_id: "event-sample" },
          },
        ],
      },
    ],
    [
      "valuations_files",
      "VALUATIONS",
      {
        id: "valuation-sample",
        object_type: "VALUATION",
        price_per_share: { amount: "1.2300", currency: "USD" },
        effective_date: manifest.as_of,
        stock_class_id: stockClass.id,
        valuation_type: "409A",
      },
    ],
    ["transactions_files", "TRANSACTIONS", transaction],
    [
      "financings_files",
      "FINANCINGS",
      {
        id: "financing-sample",
        object_type: "FINANCING",
        name: "Sample Seed",
        date: manifest.as_of,
        issuance_ids: [transaction.id],
      },
    ],
    ["documents_files", "DOCUMENTS", document],
  ].map(([collection, name, item]) => ({
    collection: collection as string,
    item,
    source: file(`${name}.json`, {
      file_type: `OCF_${name}_FILE`,
      items: [item],
    }),
  }));
  const first = stakeholders("z-holders.json", [holder, issuanceHolder]);
  const second = stakeholders("a-holders.json", [lastHolder]);
  const fields = {
    ...Object.fromEntries(
      childFiles
        .map(({ collection, source }) => [collection, [reference(source)]])
        .reverse(),
    ),
    stakeholders_files: [reference(first), reference(second)],
    comments: ["First\nline", "Fictional 🚀", ""],
  };
  const parsed = decode([
    second,
    ...childFiles.map(({ source }) => source).reverse(),
    manifestFile(fields),
    first,
  ]);
  const expectedOrder = [
    ...childFiles.slice(0, 6).map(({ source }) => source.name),
    first.name,
    second.name,
    ...childFiles.slice(6).map(({ source }) => source.name),
  ];
  expect(parsed.manifestName).toBe("sample.ocf.json");
  expect(parsed.manifest).toEqual({ ...manifest, ...fields });
  expect(parsed.files.map(({ name }) => name)).toEqual(expectedOrder);
  expect(parsed.objects).toEqual([
    issuer,
    ...childFiles.slice(0, 6).map(({ item }) => item),
    holder,
    issuanceHolder,
    lastHolder,
    ...childFiles.slice(6).map(({ item }) => item),
  ]);
  expect(parsed.objects[0]).toBe(parsed.manifest.issuer);
  expect(parsed.importContext).toEqual({
    ocf_version: "1.2.1",
    issuer_id: issuer.id,
    as_of: manifest.as_of,
    generated_at: manifest.generated_at,
    comments: fields.comments,
    package_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(Object.isFrozen(parsed.files[0].value.items[0])).toBe(true);
  expect(Object.isFrozen(parsed.importContext.comments)).toBe(true);
});

it("hashes exact named byte views in lexical order, independent of arrival order", () => {
  const source = stakeholders("holders.json");
  const backing = Buffer.concat([
    Buffer.from([0xff]),
    source.bytes,
    Buffer.from([0xff]),
  ]);
  const subview = { ...source, bytes: backing.subarray(1, -1) };
  const index = manifestFile({ stakeholders_files: [reference(source)] });
  const expectedHash = createHash("sha256")
    .update("opencharter.ocf.package.v1\0")
    .update("holders.json\0")
    .update(Buffer.from([0, 0, 0, source.bytes.length]))
    .update(source.bytes)
    .update("sample.ocf.json\0")
    .update(
      Buffer.from([0, 0, index.bytes.length >>> 8, index.bytes.length & 255]),
    )
    .update(index.bytes)
    .digest("hex");

  const original = decode([index, source]);
  const parsed = decode([subview, index]);
  expect(parsed.importContext.package_sha256).toBe(expectedHash);
  expect(parsed).toEqual(original);
  backing[backing.indexOf("holder-sample")] = "j".charCodeAt(0);
  expect(parsed).toEqual(original);
  expectFailure([index, subview], "checksum_mismatch");

  const reformatted = {
    ...index,
    bytes: Buffer.concat([index.bytes, Buffer.from("\n")]),
  };
  expect(decode([source, reformatted]).importContext.package_sha256).not.toBe(
    expectedHash,
  );
  expect(
    decode([source, { ...index, name: "renamed.json" }]).importContext
      .package_sha256,
  ).not.toBe(expectedHash);
});

it("accepts an issuer-only manifest with empty required arrays", () => {
  const parsed = decode([manifestFile()]);
  expect(parsed.files).toEqual([]);
  expect(parsed.objects).toEqual([issuer]);
  expect(parsed.importContext).not.toHaveProperty("comments");
});

it("preserves an issuer adjustment that references the manifest issuer exactly", () => {
  const transactions = file("transactions.json", {
    file_type: "OCF_TRANSACTIONS_FILE",
    items: [issuerAdjustment],
  });
  const parsed = decode([
    manifestFile({ transactions_files: [reference(transactions)] }),
    transactions,
  ]);
  expect(parsed.objects).toEqual([issuer, issuerAdjustment]);
});

it.each(["other-issuer-sample", issuer.id.toUpperCase()])(
  "rejects an issuer adjustment referencing %s despite a valid checksum",
  (issuerId) => {
    const transactions = file("transactions.json", {
      file_type: "OCF_TRANSACTIONS_FILE",
      items: [
        issuerAdjustment,
        { ...issuerAdjustment, id: "second-adjustment", issuer_id: issuerId },
      ],
    });
    expect(
      decodeOcfPackage([
        manifestFile({ transactions_files: [reference(transactions)] }),
        transactions,
      ]),
    ).toEqual({
      ok: false,
      code: "issuer_mismatch",
      message: "OCF transaction issuer does not match the manifest issuer.",
    });
  },
);

it("rejects missing, unsupported, duplicate and malformed manifests", () => {
  expectFailure([], "manifest_count");
  expectFailure([stakeholders("holders.json")], "manifest_count");
  expectFailure(
    [manifestFile(), file("other.json", manifest)],
    "manifest_count",
  );
  for (const fields of [
    { ocf_version: "1.2.0" },
    { stakeholders_files: undefined },
    { issuer: { ...issuer, id: undefined } },
    { generated_at: "yesterday" },
    { extension: { text: "synthetic" } },
  ]) {
    expectFailure([manifestFile(fields)], "invalid_schema");
  }
});

it("rejects missing, unreferenced, repeated, mismatched and corrupt siblings", () => {
  const data = stakeholders("holders.json");
  const ref = reference(data);
  expectFailure([manifestFile({ stakeholders_files: [ref] })], "missing_file");
  expectFailure([manifestFile(), data], "unexpected_file");
  expectFailure(
    [manifestFile({ stakeholders_files: [ref, ref] }), data],
    "duplicate_reference",
  );
  expectFailure(
    [manifestFile({ stakeholders_files: [ref], documents_files: [ref] }), data],
    "duplicate_reference",
  );
  expectFailure(
    [manifestFile({ stakeholders_files: [reference(manifestFile())] })],
    "duplicate_reference",
  );
  expectFailure(
    [manifestFile({ stock_classes_files: [ref] }), data],
    "file_type_mismatch",
  );
  expectFailure(
    [
      manifestFile({ stakeholders_files: [{ ...ref, md5: "a".repeat(32) }] }),
      data,
    ],
    "checksum_mismatch",
  );
  expectFailure(
    [manifestFile({ stakeholders_files: [{ filepath: data.name }] }), data],
    "invalid_schema",
  );
  const wrongItems = stakeholders(data.name, [issuer]);
  expectFailure(
    [manifestFile({ stakeholders_files: [reference(wrongItems)] }), wrongItems],
    "invalid_schema",
  );
});

it("checks the exact sibling name and rejects ambiguous or nested names with fixed errors", () => {
  const data = stakeholders("holders.json");
  expectFailure(
    [manifestFile(), data, { ...data, name: "Holders.json" }],
    "duplicate_name",
  );
  expectFailure([manifestFile(), data, data], "duplicate_name");
  expectFailure(
    [
      manifestFile({
        stakeholders_files: [{ ...reference(data), filepath: "Holders.json" }],
      }),
      data,
    ],
    "missing_file",
  );
  for (const name of [
    "",
    "holders.json\n",
    "../holders.json",
    "sub/holders.json",
    "sub\\holders.json",
    "https://example.invalid/holders.json",
    "C:holders.json",
    "%2fholders.json",
    "holdérs.json",
    "holders.json ",
    "a..json",
    "a.json.",
    "nul.json",
    "a".repeat(129),
  ]) {
    expectFailure([manifestFile(), { ...data, name }], "invalid_name");
    expectFailure(
      [
        manifestFile({
          stakeholders_files: [{ ...reference(data), filepath: name }],
        }),
      ],
      "invalid_name",
    );
  }
  expect(
    decodeOcfPackage([{ ...manifestFile(), name: "a".repeat(128) }]).ok,
  ).toBe(true);
});

it("checks duplicate IDs across siblings and against the issuer without coercion", () => {
  const first = stakeholders("first.json");
  for (const id of [holder.id, issuer.id]) {
    const second = stakeholders("second.json", [{ ...holder, id }]);
    expectFailure(
      [
        manifestFile({
          stakeholders_files: [reference(first), reference(second)],
        }),
        first,
        second,
      ],
      "duplicate_id",
    );
  }
  const prototypeId = stakeholders("proto.json", [
    { ...holder, id: "__proto__" },
    { ...holder, id: "HOLDER-SAMPLE" },
  ]);
  expect(
    decode([
      manifestFile({
        stakeholders_files: [reference(first), reference(prototypeId)],
      }),
      first,
      prototypeId,
    ]).objects,
  ).toHaveLength(4);
});

it("applies strict byte parsing before validating each file's schema", () => {
  const cases = [
    [Buffer.from([0xff]), "invalid_utf8"],
    [Buffer.from("{"), "invalid_json"],
    [Buffer.from('{"items":[],"it\\u0065ms":[]}'), "duplicate_key"],
    [Buffer.from('{"n":9007199254740992}'), "unsafe_input"],
    [Buffer.from('{"n":1.00000000000000001}'), "unsafe_input"],
    [
      Buffer.from('{"$ref":"https://example.invalid/synthetic"}'),
      "unsafe_input",
    ],
    [Buffer.from("[".repeat(41) + "null" + "]".repeat(41)), "input_limit"],
  ] as const;
  for (const [bytes, code] of cases) {
    const candidate = { name: "file.json", bytes };
    expectFailure([candidate], code);
    expectFailure(
      [manifestFile({ stakeholders_files: [reference(candidate)] }), candidate],
      code,
    );
  }
});

it("reads data views without getters and refuses unsafe file collections", () => {
  const safe = manifestFile();
  const tripwire = () => {
    throw new Error("Getter called");
  };
  const bytes = safe.bytes.slice();
  for (const key of ["buffer", "byteLength", "byteOffset", "length"]) {
    Object.defineProperty(bytes, key, { get: tripwire });
  }
  expect(decode([{ ...safe, bytes }]).manifest).toEqual(manifest);
  const revocable = Proxy.revocable([safe], {});
  revocable.revoke();
  const detached = Uint8Array.from(safe.bytes);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  for (const inputs of [
    revocable.proxy,
    new Array<OcfPackageFileInput>(1),
    [new Proxy(safe, { get: tripwire })],
    [Object.defineProperty({ ...safe }, "name", { get: tripwire })],
    [{ ...safe, bytes: new Proxy(safe.bytes, { get: tripwire }) }],
    [{ ...safe, bytes: new Uint8Array(new SharedArrayBuffer(1)) }],
    [{ ...safe, bytes: detached }],
  ]) {
    expectFailure(inputs, "invalid_collection");
  }
});

it("bounds file count, individual byte length and aggregate byte length", () => {
  const children = Array.from({ length: limits.files - 1 }, (_, index) =>
    stakeholders(`s${index}.json`, []),
  );
  expect(
    decode([
      manifestFile({ stakeholders_files: children.map(reference) }),
      ...children,
    ]).files,
  ).toHaveLength(limits.files - 1);
  expectFailure(Array<OcfPackageFileInput>(limits.files + 1), "input_limit");
  const bytes = new Uint8Array(limits.fileBytes);
  expectFailure(
    [{ name: "oversize.json", bytes: new Uint8Array(limits.fileBytes + 1) }],
    "input_limit",
  );
  expectFailure(
    [manifestFile(), { name: "one.json", bytes }, { name: "two.json", bytes }],
    "input_limit",
  );
});

it("bounds total objects including the issuer", () => {
  const items = Array.from({ length: limits.objects - 1 }, (_, index) => ({
    ...holder,
    id: `holder-${index}`,
  }));
  const children = [
    stakeholders("one.json", items.slice(0, 3000)),
    stakeholders("two.json", items.slice(3000)),
  ];
  expect(
    decode([
      manifestFile({ stakeholders_files: children.map(reference) }),
      ...children,
    ]).objects,
  ).toHaveLength(limits.objects);
  children.push(stakeholders("three.json"));
  expectFailure(
    [
      manifestFile({ stakeholders_files: children.map(reference) }),
      ...children,
    ],
    "input_limit",
  );
});

it("bounds proposal JSONB text using separators and UTF-8 byte counts", () => {
  const comments = Array<string>(135).fill("é".repeat(16_384));
  const children = [
    stakeholders("one.json", [{ ...holder, comments }]),
    stakeholders("two.json", [{ ...holder, id: "holder-two", comments }]),
  ];
  expectFailure(
    [
      manifestFile({ stakeholders_files: children.map(reference) }),
      ...children,
    ],
    "input_limit",
  );

  const contextComments = Array<string>(4).fill("é".repeat(8160));
  const fixedBytes =
    Buffer.byteLength(
      JSON.stringify({
        ...decode([manifestFile()]).importContext,
        comments: contextComments,
      }),
    ) + 14; // Six member colons, five member commas and three array commas.
  contextComments[0] += "a".repeat(limits.contextJsonbBytes - fixedBytes);
  expect(
    decode([manifestFile({ comments: contextComments })]).importContext
      .comments,
  ).toEqual(contextComments);
  contextComments[0] += "a";
  expectFailure([manifestFile({ comments: contextComments })], "input_limit");
});
