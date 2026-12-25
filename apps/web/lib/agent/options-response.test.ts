import { describe, expect, test } from "vitest";
import { assistantOptionsResponseSchema } from "./options-response.ts";

const vault = {
  id: "document-answer",
  label: "Find document evidence",
  command: { task: "vault_read", output: "answer" },
};
const ledger = {
  id: "outstanding",
  label: "How many shares are outstanding?",
  command: {
    task: "equity_cap_table",
    output: "answer",
    question: { kind: "outstanding" },
    asOf: "2026-01-28",
    revision: "1",
  },
};
const compliance = {
  id: "open-obligations",
  label: "Review open obligations",
  command: { task: "compliance_obligations" },
  complianceSelection: { kind: "list", status: "open" },
};

const record = {
  workspace: "record",
  label: "Company record",
  requests: [vault],
};
const equity = { workspace: "equity", label: "Equity", requests: [ledger] };
const obligations = {
  workspace: "compliance",
  label: "Compliance",
  requests: [compliance],
  canProposeClosure: true,
};

describe("assistant options response", () => {
  test("accepts the offered requests and an empty authorized list", () => {
    for (const workspaces of [[], [record, equity, obligations]]) {
      expect(assistantOptionsResponseSchema.parse({ workspaces })).toEqual({
        workspaces,
      });
    }
  });

  test.each([
    { workspaces: [null] },
    { workspaces: [{ ...record, workspace: "unknown" }] },
    { workspaces: [{ ...record, requests: [{ ...vault, command: null }] }] },
    {
      workspaces: [
        {
          ...equity,
          requests: [
            { ...ledger, command: { ...ledger.command, revision: 1 } },
          ],
        },
      ],
    },
    {
      workspaces: [
        {
          ...obligations,
          requests: [{ ...compliance, complianceSelection: undefined }],
        },
      ],
    },
    { workspaces: [{ ...record, requests: [ledger] }] },
    { workspaces: [{ ...record, requests: [vault, vault] }] },
    { workspaces: [record, record] },
    { workspaces: [{ ...record, canProposeClosure: true }] },
  ])("rejects invalid workspace or request data", (payload) => {
    const result = assistantOptionsResponseSchema.safeParse(payload);
    expect(result.success).toBe(false);
  });
});
