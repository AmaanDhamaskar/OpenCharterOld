import { describe, expect, it, vi } from "vitest";
import {
  equityCommandSchema,
  equityResponseSchema,
  equitySubmissionSha256,
  equityWireLimits,
  matchesEquityCommandContext,
  matchesEquityResponse,
  parseEquityCommand,
  parseEquityResponse,
} from "./index.ts";

const uuid = (digit: string) =>
  `${digit.repeat(8)}-0000-4000-8000-000000000000`;
const timestamp = "2026-12-14T11:12:13.123456+00:00";
const identity = {
  company_id: uuid("a"),
  actor_id: uuid("b"),
  membership_id: uuid("c"),
  membership_updated_at: timestamp,
  expected_revision: "9007199254740993",
};
const evidenceLink = {
  transaction_id: " TX-α🌱 ",
  kind: "instrument" as const,
  document_id: uuid("d"),
  document_version_id: uuid("e"),
};
const source =
  '[ { "id":"TX-α🌱", "example":9007199254740993, "example":1e-7 } ]\n';
const utf8 = new TextEncoder();
const decoder = new TextDecoder();

function base64url(text: string) {
  return btoa(String.fromCharCode(...utf8.encode(text)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

function decodeSource(value: string) {
  const bytes = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  return decoder.decode(
    Uint8Array.from(bytes, (character) => character.charCodeAt(0)),
  );
}
const native = {
  ...identity,
  command: "propose_native" as const,
  intent: "post_native" as const,
  submission_id: uuid("f"),
  objects_base64url: base64url(source),
  evidence: [evidenceLink],
  submission_sha256: "0".repeat(64),
};
const manifest = {
  name: "manifest.json",
  bytes_base64url: base64url('{"amount":1.0e-20}'),
};
const transactions = {
  name: "transactions.json",
  bytes_base64url: native.objects_base64url,
};
const imported = {
  ...identity,
  command: "propose_import" as const,
  intent: "import_ocf" as const,
  submission_id: native.submission_id,
  files: [manifest, transactions],
  evidence: [evidenceLink],
  submission_sha256: native.submission_sha256,
};
const execution = {
  ...identity,
  command: "execute_approved" as const,
  intent: "post_native" as const,
  request_id: uuid("1"),
  decision_id: uuid("2"),
  batch_sha256: "a".repeat(64),
  review_sha256: "b".repeat(64),
};
const proposedReceipt = {
  ...identity,
  request_id: execution.request_id,
  submission_id: native.submission_id,
  proposed_at: timestamp,
  batch_sha256: execution.batch_sha256,
  review_sha256: execution.review_sha256,
};
const executionReceipt = {
  ...identity,
  intent: execution.intent,
  request_id: execution.request_id,
  decision_id: execution.decision_id,
  batch_sha256: execution.batch_sha256,
  review_sha256: execution.review_sha256,
  posted_at: timestamp,
  posting_id: uuid("3"),
  ledger_revision: "9007199254740994",
};
const acknowledgement = {
  command: execution.command,
  receipt: executionReceipt,
};
const encode = (value: unknown) => utf8.encode(JSON.stringify(value));

function withoutJsonParse<T>(
  message: string,
  parseMessage: (bytes: Uint8Array) => T,
): T {
  const bytes = utf8.encode(message);
  const parse = vi.spyOn(JSON, "parse");
  try {
    const result = parseMessage(bytes);
    expect(parse).not.toHaveBeenCalledWith(message);
    return result;
  } finally {
    parse.mockRestore();
  }
}

function bindSubmission<T extends typeof native | typeof imported>(
  proposal: T,
) {
  return equitySubmissionSha256(proposal).then((digest) => ({
    ...proposal,
    submission_sha256: digest,
  }));
}

describe("Equity commands", () => {
  it("binds a native submission to exact bytes, identity and evidence", async () => {
    const command = await bindSubmission(native);
    // Computed independently with Node's createHash over the documented tuple.
    expect(command.submission_sha256).toBe(
      "4ddb0d72ebd71e7c20dbffb65e7ad99d9feced5230e734cbc8ed1fb68a57cb37",
    );
    const parsed = await parseEquityCommand(encode(command));
    expect(parsed).toEqual(command);
    expect(
      parsed?.command === "propose_native" &&
        decodeSource(parsed.objects_base64url),
    ).toBe(source);
    for (const patch of [
      { company_id: uuid("4") },
      { actor_id: uuid("4") },
      { membership_id: uuid("4") },
      { membership_updated_at: "2026-12-14T11:12:13.123457+00:00" },
      { expected_revision: "9007199254740992" },
      { submission_id: uuid("4") },
      { objects_base64url: base64url(source.replace("1e-7", "0.0000001")) },
      { evidence: [{ ...evidenceLink, kind: "consent" }] },
    ]) {
      await expect(
        parseEquityCommand(encode({ ...command, ...patch })),
      ).resolves.toBeUndefined();
    }
  });

  it("retains exact named import files and binds names, order and contents", async () => {
    const command = await bindSubmission(imported);
    const parsed = await parseEquityCommand(encode(command));
    expect(parsed).toEqual(command);
    expect(
      parsed?.command === "propose_import" &&
        parsed.files.map((file) => decodeSource(file.bytes_base64url)),
    ).toEqual(['{"amount":1.0e-20}', source]);
    for (const files of [
      [transactions, manifest],
      [{ ...manifest, name: "Manifest.json" }, transactions],
      [
        { ...manifest, bytes_base64url: base64url('{"amount":1e-20}') },
        transactions,
      ],
    ]) {
      await expect(
        parseEquityCommand(encode({ ...command, files })),
      ).resolves.toBeUndefined();
    }
  });

  it("compares exact values with independently verified command context", async () => {
    const parsed = await parseEquityCommand(encode(execution));
    expect(parsed).toEqual(execution);
    expect(matchesEquityCommandContext(execution, execution)).toBe(true);
    for (const [key, value] of Object.entries({
      company_id: uuid("4"),
      actor_id: uuid("4"),
      membership_id: uuid("4"),
      membership_updated_at: "2026-12-14T11:12:13.123457+00:00",
      expected_revision: "9007199254740992",
      intent: "import_ocf",
      command: "propose_native",
    })) {
      expect(
        matchesEquityCommandContext(execution, { ...execution, [key]: value }),
        key,
      ).toBe(false);
    }
  });

  it.each([
    "-1",
    "-0",
    "00",
    "+1",
    "1e0",
    "1.0",
    " 1",
    "1\n",
    "9223372036854775807",
    "9223372036854775808",
    0,
  ])(
    "rejects noncanonical or out-of-range revision %j",
    (expected_revision) => {
      expect(
        equityCommandSchema.safeParse({ ...execution, expected_revision })
          .success,
      ).toBe(false);
    },
  );

  it.each(["0", "9223372036854775806"])(
    "accepts the prior revision boundary %s exactly",
    (expected_revision) => {
      for (const command of [native, imported, execution]) {
        expect(
          equityCommandSchema.parse({ ...command, expected_revision })
            .expected_revision,
        ).toBe(expected_revision);
      }
    },
  );

  it.each([
    { actor_id: identity.actor_id.toUpperCase() },
    { request_id: "not-a-uuid" },
    { membership_updated_at: "2026-02-30T11:12:13.123456+00:00" },
    { membership_updated_at: "2026-12-14T11:12:13.1234567+00:00" },
    { membership_updated_at: "2026-12-14T11:12:13.123450+00:00" },
    { membership_updated_at: "2026-12-14T11:12:13.123456Z" },
    { membership_updated_at: "2026-12-14T10:12:13.123456-01:00" },
    { membership_updated_at: "2026-12-14T11:12+00:00" },
    { review_sha256: "A".repeat(64) },
    { review_sha256: "a".repeat(63) },
    { batch_sha256: "g".repeat(64) },
    { decision_id: undefined },
    { decision: "approve" },
    { command: "approve" },
    { command: "reject" },
    { credentials: { bearer: "fixture" } },
    { objects_base64url: "YQ" },
  ])("rejects malformed execution fields %j", (patch) => {
    expect(
      equityCommandSchema.safeParse({ ...execution, ...patch }).success,
    ).toBe(false);
  });

  it("rejects mismatched proposal intents and malformed submission digests", () => {
    expect(
      equityCommandSchema.safeParse({ ...native, intent: imported.intent })
        .success,
    ).toBe(false);
    expect(
      equityCommandSchema.safeParse({ ...imported, intent: native.intent })
        .success,
    ).toBe(false);
    expect(
      equityCommandSchema.safeParse({
        ...native,
        submission_sha256: "X".repeat(64),
      }).success,
    ).toBe(false);
  });

  it.each(["", "a", "YQ==", "YQ\n", "YQ ", "Y+", "Y/", "YR", "YWF"])(
    "rejects malformed base64url %j",
    (value) => {
      expect(
        equityCommandSchema.safeParse({ ...native, objects_base64url: value })
          .success,
      ).toBe(false);
      expect(
        equityCommandSchema.safeParse({
          ...imported,
          files: [{ ...manifest, bytes_base64url: value }],
        }).success,
      ).toBe(false);
    },
  );

  it("bounds native bytes, total import bytes, file count and body size", async () => {
    const size = equityWireLimits.sourceFrameBytes;
    const full = "A".repeat(Math.ceil((size * 4) / 3));
    expect(
      equityCommandSchema.safeParse({ ...native, objects_base64url: full })
        .success,
    ).toBe(true);
    expect(
      equityCommandSchema.safeParse({
        ...native,
        objects_base64url: "A".repeat(Math.ceil(((size + 1) * 4) / 3)),
      }).success,
    ).toBe(false);
    const files = [
      { ...manifest, bytes_base64url: full },
      { ...transactions, bytes_base64url: full },
    ];
    expect(equityCommandSchema.safeParse({ ...imported, files }).success).toBe(
      true,
    );
    expect(
      equityCommandSchema.safeParse({
        ...imported,
        files: [...files, { name: "third.json", bytes_base64url: "YQ" }],
      }).success,
    ).toBe(false);
    const fileSet = Array.from(
      { length: equityWireLimits.importFiles },
      (_, index) => ({ name: `${index}.json`, bytes_base64url: "YQ" }),
    );
    expect(
      equityCommandSchema.safeParse({ ...imported, files: fileSet }).success,
    ).toBe(true);
    expect(
      equityCommandSchema.safeParse({
        ...imported,
        files: [...fileSet, manifest],
      }).success,
    ).toBe(false);
    await expect(
      parseEquityCommand(new Uint8Array(equityWireLimits.commandBytes + 1)),
    ).resolves.toBeUndefined();
  });

  it("preserves portable OCF names with or without extensions", async () => {
    const files = [
      "Manifest",
      "Transactions.JSON",
      "Data_1-a.V2",
      "a".repeat(128),
    ].map((name) => ({ ...manifest, name }));
    const command = await bindSubmission({ ...imported, files });
    await expect(parseEquityCommand(encode(command))).resolves.toEqual(command);
  });

  it("rejects ambiguous or unsafe import labels", () => {
    for (const name of [
      "..json",
      "..\\manifest.json",
      "../manifest.json",
      "nested/manifest.json",
      "file..json",
      "file._json",
      "file.-json",
      "file.",
      "file name.json",
      "månifest.json",
      "CON",
      "prn.json",
      "Aux.data",
      "NuL.json",
      "COM0.tar.json",
      "lpt9",
      "https://example.test/file.json",
      "file.json\n",
      `${"a".repeat(124)}.json`,
    ]) {
      expect(
        equityCommandSchema.safeParse({
          ...imported,
          files: [{ ...manifest, name }],
        }).success,
        name,
      ).toBe(false);
    }
    expect(
      equityCommandSchema.safeParse({
        ...imported,
        files: [manifest, { ...manifest, name: "Manifest.json" }],
      }).success,
    ).toBe(false);
    expect(
      equityCommandSchema.safeParse({ ...imported, files: [] }).success,
    ).toBe(false);
    expect(
      equityCommandSchema.safeParse({
        ...imported,
        files: [{ ...manifest, path: "manifest.json" }],
      }).success,
    ).toBe(false);
  });

  it("checks exact evidence shape, uniqueness, number and UTF-8 size", () => {
    expect(
      equityCommandSchema.safeParse({
        ...native,
        evidence: [evidenceLink, { ...evidenceLink, kind: "consent" }],
      }).success,
    ).toBe(true);
    for (const link of [
      { ...evidenceLink, kind: "approval" },
      { ...evidenceLink, transaction_id: 42 },
      { ...evidenceLink, transaction_id: "bad\u0000id" },
      { ...evidenceLink, transaction_id: "bad\ud800id" },
      {
        ...evidenceLink,
        transaction_id: "a".repeat(equityWireLimits.transactionIdLength + 1),
      },
      { ...evidenceLink, document_id: "bad" },
      { ...evidenceLink, document_version_id: undefined },
      { ...evidenceLink, access_token: "fixture" },
    ]) {
      expect(
        equityCommandSchema.safeParse({ ...native, evidence: [link] }).success,
      ).toBe(false);
    }
    expect(
      equityCommandSchema.safeParse({
        ...native,
        evidence: [evidenceLink, { ...evidenceLink, document_id: uuid("3") }],
      }).success,
    ).toBe(false);
    const links = Array.from(
      { length: equityWireLimits.evidenceLinks },
      (_, index) => ({ ...evidenceLink, transaction_id: `tx-${index}` }),
    );
    expect(
      equityCommandSchema.safeParse({ ...native, evidence: links }).success,
    ).toBe(true);
    expect(
      equityCommandSchema.safeParse({
        ...native,
        evidence: [evidenceLink, ...links],
      }).success,
    ).toBe(false);
    const wideLinks = links.slice(0, 64).map((link) => ({
      ...link,
      transaction_id: `${link.transaction_id}-${"é".repeat(16_000)}`,
    }));
    expect(
      equityCommandSchema.safeParse({ ...native, evidence: wideLinks }).success,
    ).toBe(true);
    expect(
      equityCommandSchema.safeParse({
        ...native,
        evidence: [
          ...wideLinks,
          { ...wideLinks[0], transaction_id: `extra-${"é".repeat(16_000)}` },
          { ...wideLinks[1], transaction_id: `more-${"é".repeat(16_000)}` },
        ],
      }).success,
    ).toBe(false);
  });

  it("parses the largest permitted evidence and file arrays together", async () => {
    const evidence = Array.from(
      { length: equityWireLimits.evidenceLinks },
      (_, index) => ({
        ...evidenceLink,
        transaction_id: `tx-${index}":{[,,]}\\`,
      }),
    );
    const files = Array.from(
      { length: equityWireLimits.importFiles },
      (_, index) => ({ ...manifest, name: `file-${index}` }),
    );
    const command = await bindSubmission({ ...imported, evidence, files });
    await expect(parseEquityCommand(encode(command))).resolves.toEqual(command);
  });

  it.each([
    [
      "nested containers",
      `{"extra":${"[".repeat(10_000)}"leaf"${"]".repeat(10_000)}}`,
    ],
    ["array entries", `{"extra":[${'"x",'.repeat(75_000)}"x"]}`],
    [
      "object members",
      `{"extra":{${Array.from({ length: 75_000 }, (_, index) => `"key${index}":"x"`).join(",")}}`,
    ],
  ])("rejects excessive %s before JSON.parse", async (_, message) => {
    expect(utf8.encode(message).byteLength).toBeLessThan(
      equityWireLimits.commandBytes,
    );
    await expect(
      withoutJsonParse(message, parseEquityCommand),
    ).resolves.toBeUndefined();
  });

  it("rejects duplicate keys, noncanonical outer JSON and invalid UTF-8", async () => {
    const command = await bindSubmission(native);
    const json = JSON.stringify(command);
    for (const message of [
      `{"actor_id":"${uuid("4")}",${json.slice(1)}`,
      `{"\\u0061ctor_id":"${identity.actor_id}",${json.slice(1)}`,
      json.replace('"instrument"', '"consent","kind":"instrument"'),
      `{"__proto__":{},${json.slice(1)}`,
      `\uFEFF${json}`,
      ` ${json}`,
      `${json}\n`,
      `${json}{}`,
      json.slice(0, -1),
    ]) {
      await expect(
        parseEquityCommand(utf8.encode(message)),
      ).resolves.toBeUndefined();
    }
    await expect(
      parseEquityCommand(Uint8Array.of(0xc3, 0x28)),
    ).resolves.toBeUndefined();
  });
});

describe("Equity responses", () => {
  it.each([native, imported])(
    "matches the T47 receipt for $command",
    async (proposal) => {
      const command = await bindSubmission(proposal);
      const response = {
        command: command.command,
        submission_sha256: command.submission_sha256,
        receipt: { ...proposedReceipt, intent: command.intent },
      };
      const parsed = equityResponseSchema.parse(response);
      expect(parseEquityResponse(encode(response))).toEqual(parsed);
      expect(matchesEquityResponse(parsed, command)).toBe(true);
      expect(
        matchesEquityResponse(
          equityResponseSchema.parse({
            ...response,
            submission_sha256: "e".repeat(64),
          }),
          command,
        ),
      ).toBe(false);
      expect(
        matchesEquityResponse(
          equityResponseSchema.parse({
            ...response,
            receipt: { ...response.receipt, submission_id: uuid("4") },
          }),
          command,
        ),
      ).toBe(false);
      expect(
        equityResponseSchema.safeParse({
          ...response,
          receipt: {
            ...response.receipt,
            intent:
              response.receipt.intent === native.intent
                ? imported.intent
                : native.intent,
          },
        }).success,
      ).toBe(false);
      expect(
        equityResponseSchema.safeParse({
          ...response,
          receipt: { ...response.receipt, objects: [] },
        }).success,
      ).toBe(false);
    },
  );

  it("binds the execution acknowledgement to the approved request and exact new revision", () => {
    const parsed = equityResponseSchema.parse(acknowledgement);
    expect(parseEquityResponse(encode(acknowledgement))).toEqual(parsed);
    expect(matchesEquityResponse(parsed, execution)).toBe(true);
    for (const [key, value] of Object.entries({
      actor_id: uuid("4"),
      company_id: uuid("4"),
      membership_id: uuid("4"),
      membership_updated_at: "2026-12-14T11:12:13.123457+00:00",
      expected_revision: "9007199254740994",
      request_id: uuid("4"),
      decision_id: uuid("4"),
      review_sha256: "e".repeat(64),
      batch_sha256: "e".repeat(64),
      intent: "import_ocf",
    })) {
      expect(
        matchesEquityResponse(parsed, { ...execution, [key]: value }),
        key,
      ).toBe(false);
    }
    expect(matchesEquityResponse(parsed, native)).toBe(false);
    for (const patch of [
      { ledger_revision: execution.expected_revision },
      { ledger_revision: "9007199254740995" },
      {
        ledger_revision: "9223372036854775808",
        expected_revision: "9223372036854775807",
      },
      { ledger_revision: "invalid" },
      { expected_revision: "invalid" },
      { posted_at: "invalid" },
      { review_sha256: "g".repeat(64) },
      { posting_id: undefined },
      { evidence: [evidenceLink] },
    ]) {
      expect(
        equityResponseSchema.safeParse({
          ...acknowledgement,
          receipt: { ...executionReceipt, ...patch },
        }).success,
        JSON.stringify(patch),
      ).toBe(false);
    }
  });

  it("acknowledges a final posting at the bigint ceiling", async () => {
    const command = { ...execution, expected_revision: "9223372036854775806" };
    const response = {
      ...acknowledgement,
      receipt: {
        ...executionReceipt,
        expected_revision: command.expected_revision,
        ledger_revision: "9223372036854775807",
      },
    };
    await expect(parseEquityCommand(encode(command))).resolves.toEqual(command);
    const parsed = parseEquityResponse(encode(response));
    expect(parsed).toEqual(response);
    expect(parsed && matchesEquityResponse(parsed, command)).toBe(true);

    const receipt = { ...proposedReceipt, intent: native.intent };
    const proposal = {
      command: native.command,
      submission_sha256: native.submission_sha256,
    };
    expect(
      parseEquityResponse(
        encode({
          ...proposal,
          receipt: { ...receipt, expected_revision: command.expected_revision },
        }),
      ),
    ).toBeDefined();
    expect(
      parseEquityResponse(
        encode({
          ...proposal,
          receipt: {
            ...receipt,
            expected_revision: response.receipt.ledger_revision,
          },
        }),
      ),
    ).toBeUndefined();
  });

  it("rejects duplicate receipt keys and overlong responses", () => {
    const duplicate = JSON.stringify(acknowledgement).replace(
      '"receipt":{',
      `"receipt":{"request_id":"${uuid("4")}",`,
    );
    expect(parseEquityResponse(utf8.encode(duplicate))).toBeUndefined();
    expect(
      parseEquityResponse(new Uint8Array(equityWireLimits.responseBytes + 1)),
    ).toBeUndefined();
  });

  it.each([
    ["nested containers", '{"receipt":{"extra":{}}}'],
    ["array entries", `{"receipt":[${'"x",'.repeat(32)}"x"]}`],
  ])("rejects excessive response %s before JSON.parse", (_, message) => {
    expect(utf8.encode(message).byteLength).toBeLessThan(
      equityWireLimits.responseBytes,
    );
    expect(withoutJsonParse(message, parseEquityResponse)).toBeUndefined();
  });
});
