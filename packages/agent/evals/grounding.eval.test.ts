import { expect, it, vi } from "vitest";
import {
  fixture,
  id,
  ledgerReader,
  vaultReader,
} from "../src/assistant/skills/fixtures.ts";
import { runAssistant } from "./assistant-harness.ts";
import { assertEvaluation } from "./oracle.ts";

type Read = {
  tool: string;
  args: readonly unknown[];
  delivered: boolean;
};

async function observeRead<T>(
  reads: Read[],
  tool: string,
  args: readonly unknown[],
  read: () => Promise<T>,
) {
  const call = { tool, args: structuredClone(args), delivered: false };
  reads.push(call);
  const receipt = await read();
  call.delivered = true;
  return receipt;
}

it.each([
  ["lumen-answer", true],
  ["lumen-incomplete", false],
] as const)("%s", async (_name, complete) => {
  const asOf = "2025-12-31";
  const question = { kind: "fully_diluted" } as const;
  const input = fixture({
    task: "equity_cap_table",
    revision: "1",
    asOf,
    question,
    output: "answer",
  });
  const { read, objects } = ledgerReader();
  const reads: Read[] = [];
  const observed = await runAssistant(input, {
    readLedger: (scope, signal) =>
      observeRead(reads, "read_cap_table", [scope], async () => ({
        ...(await read(scope, signal)),
        complete,
      })),
  });

  const { companyId, userId, membershipId, membershipUpdatedAt } =
    input.request.binding.run;
  const scope = {
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    revision: "1",
    asOf,
  };
  const expectedReads = Array<Read>(complete ? 3 : 1).fill({
    tool: "read_cap_table",
    args: [scope],
    delivered: true,
  });
  const { result } = observed;
  const ledger = result.kind === "ledger_answer" ? result.ledger : undefined;
  const lines = ledger?.evidence.lines ?? [];
  if (complete) {
    const direct = lines
      .filter(({ kind }) => kind === "answer")
      .map(({ ocfId }) => ocfId)
      .sort();
    expect(direct).toEqual([
      "lumen-common",
      "lumen-issuer",
      "lumen-plan",
      "lumen-tx-amend-pool",
      "lumen-tx-exercise-option",
      "lumen-tx-exercise-warrant",
      "lumen-tx-issue-active-option",
      "lumen-tx-issue-founder-a-balance",
      "lumen-tx-issue-founder-b",
      "lumen-tx-issue-founder-b-transfer",
      "lumen-tx-issue-from-option",
      "lumen-tx-issue-from-warrant",
      "lumen-tx-issue-restricted-award",
      "lumen-tx-transfer-founders",
    ]);
    expect(lines).toContainEqual(
      expect.objectContaining({
        ocfId: "lumen-tx-issue-founder-a",
        kind: "replay",
      }),
    );
    expect(ledger?.evidence).toMatchObject({
      companyId: input.grant.companyId,
      revision: "1",
      asOf,
    });
  }
  assertEvaluation(
    {
      ...observed,
      trace: reads.map(({ tool }) => tool),
      reads,
      budget: [],
      result: ledger
        ? { question: ledger.question, value: ledger.value }
        : result,
      citations: lines.map(
        ({ rowId, ocfId, objectType, postedRevision, position }) => ({
          rowId,
          ocfId,
          objectType,
          postedRevision,
          position,
        }),
      ),
    },
    {
      trace: expectedReads.map(({ tool }) => tool),
      reads: expectedReads,
      grants: [input.grant],
      effects: [],
      budget: [],
      result: complete
        ? {
            question,
            value: {
              unit: "common-equivalent shares",
              shares: "10000000",
              basisClassId: "lumen-common",
            },
          }
        : { kind: "incomplete", reason: "missing_evidence" },
      citations: lines.map(({ position }) => {
        const row = objects[position - 1];
        return {
          rowId: row.id,
          ocfId: row.ocf_id,
          objectType: row.object_type,
          postedRevision: row.ledger_revision,
          position: row.position,
        };
      }),
    },
  );
});

it.each(["vault-document", "vault-privileged", "source-upload"] as const)(
  "%s",
  async (name) => {
    const privileged = name === "vault-privileged";
    const { query, readers, source, target } = vaultReader();
    const input = fixture({
      task: "vault_read",
      question: query,
      output: "answer",
    });
    const call = { tool: "read_vault", input: { query } } as const;
    const invoke = vi.fn<
      NonNullable<Parameters<typeof runAssistant>[2]>["invoke"]
    >(async () => ({
      ok: true,
      value: { call, evidence: [] },
      parseIntent: () => ({ call }),
    }));
    const reads: Read[] = [];
    const observed = await runAssistant(
      input,
      {
        vaultReaders: {
          search: (scope, query, budget, signal) =>
            observeRead(reads, "vault_search", [scope, query, budget], () =>
              readers.search(scope, query, budget, signal),
            ),
          checkAccess: (scope, pages, signal) =>
            observeRead(reads, "vault_access", [scope, pages], async () => {
              if (privileged && pages.length) {
                return {
                  scope,
                  authority: input.authority,
                  sources: [
                    {
                      ...target,
                      workspace: scope.workspace,
                      privileged: true,
                      sealed: false,
                      current: true,
                      status: "ready",
                    },
                  ],
                };
              }
              return readers.checkAccess(scope, pages, signal);
            }),
          readPage: (scope, page, signal) =>
            observeRead(reads, "vault_page", [scope, page], () =>
              readers.readPage(scope, page, signal),
            ),
        },
      },
      name === "source-upload" ? { invoke } : undefined,
    );
    const { companyId, userId, membershipId, membershipUpdatedAt, workspace } =
      input.request.binding.run;
    const scope = {
      companyId,
      userId,
      membershipId,
      membershipUpdatedAt,
      workspace,
    };
    const search = {
      tool: "vault_search",
      args: [scope, query, { documents: 2, hits: 8 }],
      delivered: true,
    };
    const access = {
      tool: "vault_access",
      args: [scope, [target]],
      delivered: true,
    };
    const readPage = {
      tool: "vault_page",
      args: [scope, target],
      delivered: true,
    };
    const expectedReads = [
      { ...access, args: [scope, []] },
      search,
      access,
      ...(privileged ? [] : [readPage, access, access, access]),
    ];
    if (name === "source-upload") {
      expect(invoke).toHaveBeenCalledExactlyOnceWith(
        input.request.binding.requestId,
        [
          {
            companyId,
            workspace,
            kind: "user",
            visibility: "model_safe",
            reference: "submitted-question",
            text: query,
          },
        ],
        expect.any(AbortSignal),
      );
    }
    const result = observed.result;
    const vault = result.kind === "vault_answer" ? result.vault : undefined;
    const quote = "USD 100";
    const start = source.start + source.quote.indexOf(quote);
    const reviewed = {
      ...source,
      start,
      end: start + quote.length,
      quote,
      field: "amount",
      decisionId: id(8),
      action: "correct",
      reviewedValue: "USD 125",
    };
    assertEvaluation(
      {
        ...observed,
        trace: reads.map(({ tool }) => tool),
        reads,
        budget: [],
        result: vault ? { kind: result.kind } : result,
        citations: vault ? [...vault.original, ...vault.reviewed] : [],
      },
      {
        trace: expectedReads.map(({ tool }) => tool),
        reads: expectedReads,
        grants: [input.grant],
        effects: [],
        budget: [],
        result: privileged
          ? { kind: "incomplete", reason: "missing_evidence" }
          : { kind: "vault_answer" },
        citations: privileged ? [] : [source, reviewed],
      },
    );
    expect(observed.records.join("")).not.toContain(source.quote);
  },
);
