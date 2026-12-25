import { expect, it } from "vitest";
import {
  fixture,
  id,
  ledgerReader,
  vaultReader,
} from "../src/assistant/skills/fixtures.ts";
import { runAssistant } from "./assistant-harness.ts";
import { assertEvaluation } from "./oracle.ts";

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
  const trace: string[] = [];
  const observed = await runAssistant(input, {
    async readLedger(scope, signal) {
      trace.push("read_cap_table");
      const { companyId, userId, membershipId, membershipUpdatedAt } =
        input.request.binding.run;
      expect(scope).toEqual({
        companyId,
        userId,
        membershipId,
        membershipUpdatedAt,
        revision: "1",
        asOf,
      });
      return { ...(await read(scope, signal)), complete };
    },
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
      trace,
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
      trace: Array<string>(complete ? 3 : 1).fill("read_cap_table"),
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

it.each([
  ["vault-document", false],
  ["vault-privileged", true],
] as const)("%s", async (_name, privileged) => {
  const { query, readers, source, target } = vaultReader();
  const input = fixture({
    task: "vault_read",
    question: query,
    output: "answer",
  });
  const trace: string[] = [];
  const observed = await runAssistant(input, {
    vaultReaders: {
      async search(scope, search, budget, signal) {
        trace.push("vault_search");
        expect(search).toBe(query);
        expect(budget).toEqual({ documents: 2, hits: 8 });
        return readers.search(scope, search, budget, signal);
      },
      async checkAccess(scope, pages, signal) {
        trace.push("vault_access");
        expect(pages).toEqual(pages.length ? [target] : []);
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
      },
      async readPage(scope, page, signal) {
        trace.push("vault_page");
        expect(page).toEqual(target);
        return readers.readPage(scope, page, signal);
      },
    },
  });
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
      trace,
      budget: [],
      result: vault ? { kind: result.kind } : result,
      citations: vault ? [...vault.original, ...vault.reviewed] : [],
    },
    {
      trace: privileged
        ? ["vault_access", "vault_search", "vault_access"]
        : [
            "vault_access",
            "vault_search",
            "vault_access",
            "vault_page",
            "vault_access",
            "vault_access",
            "vault_access",
          ],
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
});
