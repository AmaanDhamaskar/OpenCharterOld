import { describe, expect, test } from "vitest";
import { answerVaultQuestion } from "../../../../../../packages/agent/src/skills/vault/answer.ts";
import {
  corrected,
  decisionId,
  decisions,
  derivative,
  document,
  fixture,
  id,
  scope,
  text,
} from "./fixture.ts";

const call = { tool: "read_vault", input: { query: "purchase amount" } };
const withheld = { status: "incomplete", original: [], reviewed: [] };
const signal = () => new AbortController().signal;

test("returns exact page citations and authenticated corrections", async () => {
  const doc = document(11, ["Synthetic cover", text]);
  const f = await fixture([doc]);
  f.state.corrected = true;
  const result = await answerVaultQuestion(f.readers, f.grant, call);
  const page = { documentId: id(11), versionId: id(111), page: 2 };
  const originalValue = "USD 12.50";
  expect(result).toMatchObject({
    status: "grounded",
    format: "plain_text",
    original: [
      {
        ...page,
        title: "Synthetic agreement",
        quote: text,
        start: 0,
        end: text.length,
        occurrence: 1,
      },
    ],
    reviewed: [
      {
        ...page,
        action: "correct",
        decisionId,
        reviewedValue: corrected,
        quote: originalValue,
        start: text.indexOf(originalValue),
        end: text.indexOf(originalValue) + originalValue.length,
        occurrence: 1,
      },
    ],
  });
  expect(
    f.audits.map(({ procedure, args }) => [
      procedure,
      args.p_purpose,
      args.p_derivative,
    ]),
  ).toEqual([
    [derivative, "search", "text"],
    [derivative, "review", "text"],
    [derivative, "review", "suggestions"],
    [decisions, undefined, undefined],
  ]);
  for (const { args } of f.audits) {
    expect(args).toMatchObject({
      p_company_id: scope.companyId,
      p_actor_id: scope.userId,
      p_document_id: page.documentId,
      p_version_id: page.versionId,
    });
  }
});

test("keeps a skipped cursor in the two-document window", async () => {
  const queued = document(12);
  queued.ready = false;
  const f = await fixture([document(11), queued, document(13)]);
  const result = await answerVaultQuestion(f.readers, f.grant, call);
  expect(result.status).toBe("incomplete");
  expect(result.original.map(({ documentId }) => documentId)).toEqual([id(11)]);
  expect(f.calls.some(({ args }) => args.p_document_id === id(13))).toBe(false);
  expect(f.audits.every(({ args }) => args.p_document_id === id(11))).toBe(
    true,
  );
});

test("returns the top eight hits and marks truncation partial", async () => {
  const pages = ["Purchase", ...Array<string>(9).fill(text)];
  const f = await fixture([document(11, pages)]);
  const result = await answerVaultQuestion(f.readers, f.grant, call);
  expect(result.status).toBe("incomplete");
  expect(result.original.map(({ page }) => page)).toEqual([
    2, 3, 4, 5, 6, 7, 8, 9,
  ]);
  expect(
    f.audits.filter(({ procedure }) => procedure === decisions),
  ).toHaveLength(8);
});

test.each(["search", "review", "decisions"] as const)(
  "withholds evidence after %s audit failure before opening its payload",
  async (step) => {
    const f = await fixture();
    f.intercept(({ procedure, args }) => {
      if (
        step === "decisions" ? procedure === decisions : args.p_purpose === step
      ) {
        return { body: { code: "P0001" }, status: 400 };
      }
    });
    expect(await answerVaultQuestion(f.readers, f.grant, call)).toMatchObject(
      withheld,
    );
    expect(f.unwrapCompanyKey).toHaveBeenCalledTimes(step === "search" ? 0 : 1);
  },
);

test.each([undefined, "", "true", "https://unverified.example"])(
  "disables the reader when gateway verification is %j",
  async (verifiedGateway) => {
    const f = await fixture();
    expect(f.createReaders(verifiedGateway)).toBeNull();
    expect(f.calls).toHaveLength(0);
    expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
  },
);

test("accepts an unambiguous applied commit preference", async () => {
  const f = await fixture();
  f.intercept(({ procedure }, reply) => {
    if (procedure === derivative || procedure === decisions)
      return { ...reply, preferenceApplied: "tx=commit" };
  });
  const result = await answerVaultQuestion(f.readers, f.grant, call);
  expect(result.status).toBe("grounded");
  expect(result.original.map(({ documentId }) => documentId)).toEqual([id(11)]);
  expect(f.audits).toHaveLength(4);
});

describe.each([
  { material: "search text", purpose: "search", derivative: "text", prior: 0 },
  { material: "review text", purpose: "review", derivative: "text", prior: 1 },
  {
    material: "review suggestions",
    purpose: "review",
    derivative: "suggestions",
    prior: 2,
  },
  { material: "term decisions", prior: 3 },
])("$material audit", ({ purpose, derivative: kind, prior }) => {
  test.each([
    { preference: "tx=rollback" },
    { preference: "tx=commit, tx=rollback" },
    { preference: ["tx=rollback", "tx=commit"] },
    { preference: ["tx=commit", "tx=commit"] },
  ])("rejects $preference before decryption", async ({ preference }) => {
    const f = await fixture();
    f.intercept(({ procedure, args }, reply) => {
      const target =
        purpose === undefined
          ? procedure === decisions
          : args.p_purpose === purpose && args.p_derivative === kind;
      if (target)
        return {
          ...reply,
          preferenceApplied: preference,
          auditCommitted: false,
        };
    });
    expect(await answerVaultQuestion(f.readers, f.grant, call)).toMatchObject(
      withheld,
    );
    expect(f.calls.at(-1)?.procedure).toBe(purpose ? derivative : decisions);
    expect(f.audits).toHaveLength(prior);
    expect(f.unwrapCompanyKey).toHaveBeenCalledTimes(prior === 0 ? 0 : 1);
  });
});

test("rejects a rollback preference in trailers", async () => {
  const f = await fixture();
  f.intercept(({ args }, reply) => {
    if (args.p_purpose === "search")
      return {
        ...reply,
        preferenceApplied: "tx=commit",
        preferenceTrailer: "tx=rollback",
        auditCommitted: false,
      };
  });
  expect(await answerVaultQuestion(f.readers, f.grant, call)).toMatchObject(
    withheld,
  );
  expect(f.calls.at(-1)?.procedure).toBe(derivative);
  expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
});

test.each([
  "company_id",
  "document_id",
  "document_version_id",
  "page_count",
] as const)(
  "rejects a successful search receipt with mismatched %s before decryption",
  async (field) => {
    const f = await fixture();
    f.intercept(({ args }, reply) => {
      if (args.p_purpose === "search") {
        const value = field === "page_count" ? 2 : id(999);
        return { body: { ...reply.body, [field]: value } };
      }
    });
    expect(await answerVaultQuestion(f.readers, f.grant, call)).toMatchObject(
      withheld,
    );
    expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
  },
);

test("rejects pages beyond the extracted version", async () => {
  const f = await fixture();
  const page = { documentId: id(11), versionId: id(111), page: 2 };
  await expect(f.readers.readPage(scope, page, signal())).rejects.toThrow(
    "Vault evidence is unavailable.",
  );
  expect(f.audits).toHaveLength(0);
  expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
});

test("rechecks the selected head after the search audit", async () => {
  const doc = document(11);
  const f = await fixture([doc]);
  f.intercept(({ args }) => {
    if (args.p_purpose === "search") doc.source.versionId = id(211);
  });
  expect(await answerVaultQuestion(f.readers, f.grant, call)).toMatchObject(
    withheld,
  );
  expect(f.audits).toHaveLength(1);
  expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
});

test("rechecks the actor after the page audits", async () => {
  const f = await fixture();
  f.intercept(({ procedure }) => {
    if (procedure === decisions) f.state.revoked = true;
  });
  expect(await answerVaultQuestion(f.readers, f.grant, call)).toMatchObject(
    withheld,
  );
  expect(f.audits).toHaveLength(4);
  expect(f.unwrapCompanyKey).toHaveBeenCalledTimes(1);
});

test("rechecks access on return from opening a page", async () => {
  const f = await fixture();
  const unwrap = f.unwrapCompanyKey.getMockImplementation()!;
  f.unwrapCompanyKey.mockImplementation((companyId, envelope) => {
    f.state.revoked = true;
    return unwrap(companyId, envelope);
  });
  const page = { documentId: id(11), versionId: id(111), page: 1 };
  await expect(f.readers.readPage(scope, page, signal())).rejects.toThrow(
    "Vault evidence is unavailable.",
  );
  expect(f.audits).toHaveLength(3);
  expect(f.unwrapCompanyKey).toHaveBeenCalled();
});

test.each([
  { classification: { workspace: "equity" }, status: "grounded" },
  { classification: { privileged: true }, status: "grounded" },
  {
    classification: { mediaType: "application/pkcs7-mime" },
    status: "incomplete",
  },
])("cites authorized sources with $classification", async ({
  classification,
  status,
}) => {
  const other = { ...document(12), ...classification };
  const f = await fixture([document(11), other]);
  const result = await answerVaultQuestion(f.readers, f.grant, call);
  expect(result.status).toBe(status);
  expect(result.original.map(({ documentId }) => documentId)).toEqual([id(11)]);
  expect(f.audits.map(({ args }) => args.p_document_id)).toEqual(
    Array<string>(4).fill(id(11)),
  );
});

test("rejects selection that returns an out-of-scope document", async () => {
  const other = { ...document(12), workspace: "equity" };
  const f = await fixture([document(11), other], {
    returnUnfilteredDocuments: true,
  });
  expect(await answerVaultQuestion(f.readers, f.grant, call)).toMatchObject(
    withheld,
  );
  expect(f.audits).toHaveLength(0);
  expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
});

test("preserves citation offsets and marks skipped segments partial", async () => {
  const longWord = "q".repeat(2049);
  const suffix = " " + text;
  const f = await fixture([document(11, [longWord + suffix])]);
  const result = await answerVaultQuestion(f.readers, f.grant, call);
  expect(result.status).toBe("incomplete");
  expect(result.original).toMatchObject([
    {
      page: 1,
      start: longWord.length,
      end: longWord.length + suffix.length,
      quote: suffix,
    },
  ]);
});

test("honors cancellation during an audited derivative read", async () => {
  const f = await fixture();
  const controller = new AbortController();
  f.intercept(({ args }) => {
    if (args.p_purpose === "search") controller.abort();
  });
  expect(
    await answerVaultQuestion(f.readers, f.grant, call, controller.signal),
  ).toMatchObject(withheld);
  expect(f.audits).toHaveLength(1);
  expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
});
