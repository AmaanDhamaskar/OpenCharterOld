import { projectVaultWireEvidence } from "@opencharter/core";
import { expect, test } from "vitest";
import { answerVaultQuestion } from "../../../../../../packages/agent/src/skills/vault/answer.ts";
import {
  decisions,
  derivative,
  document,
  fixture,
  id,
} from "../../readers/vault/fixture.ts";
import { createAssistantHistoryResourceCheck } from "./index.ts";

type Check = NonNullable<
  ReturnType<typeof createAssistantHistoryResourceCheck>
>;
type Input = Parameters<Check>[0];

async function vaultHistory() {
  const doc = document(11);
  const f = await fixture([doc]);
  f.state.corrected = true;
  const query = "purchase amount";
  const call = { tool: "read_vault", input: { query } } as const;
  const answer = await answerVaultQuestion(f.readers, f.grant, call);
  const vault = projectVaultWireEvidence(answer);
  if (!vault || vault.reviewed.length !== 1) throw new Error("Missing term");
  const { run, runId, accessToken } = f.session;
  const binding = { run, runId, requestId: id(603) };
  const input = {
    registration: { binding, originalSessionId: id(604) },
    viewer: { sessionId: f.originalSessionId, accessToken },
    signal: new AbortController().signal,
    projection: {
      kind: "assistant",
      request: {
        version: 1,
        binding,
        command: { task: "vault_read", question: query, output: "answer" },
      },
      revision: 8,
      complete: true,
      selection: null,
      route: { kind: "dispatch", call },
      verificationFailure: null,
      outputReference: undefined,
      result: { kind: "incomplete", reason: "partial_record", vault },
    },
  } satisfies Input;
  f.state.runEnded = true;
  const check = createAssistantHistoryResourceCheck({
    env: f.env,
    companyKeys: { unwrapCompanyKey: f.unwrapCompanyKey },
  })!;
  return { f, doc, input, check };
}

test("reauthorizes partial and draft excerpts through committed exact-page audits", async () => {
  const { f, input, check } = await vaultHistory();
  const start = f.audits.length;
  await expect(check(input)).resolves.toBe(true);
  const audits = f.audits.slice(start);
  expect(
    audits.map(({ procedure, args }) => [
      procedure,
      args.p_purpose,
      args.p_derivative,
    ]),
  ).toEqual([
    [derivative, "review", "text"],
    [derivative, "review", "suggestions"],
    [decisions, undefined, undefined],
  ]);
  const calls = f.calls.map(({ procedure }) => procedure);
  expect(calls).not.toContain("read_agent_run");
  const { projection } = input;
  await expect(
    check({
      ...input,
      projection: {
        ...projection,
        request: {
          ...projection.request,
          command: { ...projection.request.command, output: "record_summary" },
        },
        result: {
          kind: "record_draft",
          ledger: null,
          vault: projection.result.vault,
          partialSearch: true,
        },
      },
    }),
  ).resolves.toBe(true);
});

test("rejects stale review evidence, changed quotes and ineligible versions", async () => {
  const { f, doc, input, check } = await vaultHistory();
  f.state.corrected = false;
  await expect(check(input)).resolves.toBe(false);

  f.state.corrected = true;
  doc.pages[0].text = doc.pages[0].text.replace("Ignore", "Depart");
  await expect(check(input)).resolves.toBe(false);

  const audits = f.audits.length;
  doc.privileged = true;
  await expect(check(input)).resolves.toBe(false);
  doc.privileged = false;
  doc.source.versionId = id(999);
  await expect(check(input)).resolves.toBe(false);
  expect(f.audits).toHaveLength(audits);
});

test("withholds missing or unaudited evidence before opening document text", async () => {
  const { f, input, check } = await vaultHistory();
  const audits = f.audits.length;
  f.unwrapCompanyKey.mockClear();
  f.state.title = "Changed synthetic title";
  await expect(check(input)).resolves.toBe(false);
  f.state.title = "Synthetic agreement";
  f.intercept(({ args }, reply) => {
    if (args.p_derivative === "text") {
      return {
        ...reply,
        preferenceApplied: "tx=rollback",
        auditCommitted: false,
      };
    }
  });
  await expect(check(input)).resolves.toBe(false);
  expect(f.audits).toHaveLength(audits);
  expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
});

test("confirms saved financing terms with the M2 offline interpreter", async () => {
  const f = await fixture();
  const run = {
    ...f.session.run,
    workspace: "equity",
    task: "equity_simulation",
  } as const;
  const binding = { run, runId: f.session.runId, requestId: id(603) };
  const question = "Raise $1m at $4m pre-money";
  const input = {
    registration: { binding, originalSessionId: id(604) },
    viewer: {
      sessionId: f.originalSessionId,
      accessToken: f.session.accessToken,
    },
    signal: new AbortController().signal,
    projection: {
      kind: "assistant",
      revision: 8,
      request: { version: 1, binding, command: { task: run.task, question } },
      complete: true,
      selection: null,
      route: {
        kind: "dispatch",
        call: { tool: "draft_simulation", input: { question } },
      },
      verificationFailure: null,
      outputReference: undefined,
      result: {
        kind: "financing_draft",
        requiresConfirmation: true,
        proposal: {
          cash: "1000000",
          valuation: "4000000",
          valuationBasis: "pre-money",
          poolKind: "fixed",
          poolValue: "0",
          poolTiming: "pre-money",
          leadCash: "0",
        },
      },
    },
  } satisfies Input;
  const check = createAssistantHistoryResourceCheck({ env: f.env })!;
  await expect(check(input)).resolves.toBe(true);

  const { projection } = input;
  await expect(
    check({
      ...input,
      projection: {
        ...projection,
        result: {
          ...projection.result,
          proposal: { ...projection.result.proposal, valuation: "5000000" },
        },
      },
    }),
  ).resolves.toBe(false);
  expect(f.calls).toEqual([]);
});
