import { describe, expect, it, vi } from "vitest";
import { verifyClosureHistoryReceipts } from "./index.ts";
import type { ActionReceipt } from "./receipts.ts";

type Input = Parameters<typeof verifyClosureHistoryReceipts>[0];
type Projection = Extract<
  NonNullable<Input["recovery"]["projection"]>,
  { kind: "closure" }
>;
type Outcome = NonNullable<Projection["outcome"]>;

const uuid = (value: number) =>
  "00000000-0000-4000-8000-" + value.toString(16).padStart(12, "0");
const company = uuid(1);
const actor = uuid(2);
const member = uuid(3);
const run = uuid(4);
const request = uuid(5);
const obligation = uuid(6);
const memberVersion = "2026-01-01T00:00:00.123456Z";
const proposed = "2026-01-02T00:00:00.123456+00:00";
const expires = "2026-01-03T00:00:00.123456+00:00";
const edited = "2026-01-02T01:00:00.123457+00:00";
const childExpiry = "2026-01-03T01:00:00.123457+00:00";

function action(
  index = 0,
  changes: Partial<ActionReceipt> = {},
): ActionReceipt {
  return {
    action_id: uuid(100 + index),
    effect: "close_obligation",
    obligation_id: obligation,
    obligation_revision: 7,
    evidence_document_id: uuid(200 + index),
    evidence_document_version_id: uuid(300 + index),
    proposed_at: proposed,
    expires_at: expires,
    status: "pending",
    review_id: null,
    reviewed_at: null,
    decision_id: null,
    decision: null,
    decided_at: null,
    decided_by: null,
    replacement_action_id: null,
    job_id: null,
    job_status: null,
    execution_id: null,
    executed_at: null,
    executed_obligation_revision: null,
    ...changes,
  };
}

function decided(index: number, at: string, changes: Partial<ActionReceipt>) {
  return {
    review_id: uuid(400 + index),
    reviewed_at: at,
    decision_id: uuid(500 + index),
    decided_at: at,
    decided_by: uuid(600 + index),
    job_id: uuid(700 + index),
    job_status: "queued",
    ...changes,
  } satisfies Partial<ActionReceipt>;
}

function outcome(receipt: ActionReceipt): Outcome {
  const identity = {
    company_id: company,
    run_id: run,
    action_id: receipt.action_id,
    job_id: receipt.job_id!,
    decision_id: receipt.decision_id!,
    review_id: receipt.review_id!,
    decided_by: receipt.decided_by!,
  };
  if (receipt.status === "executed") {
    return {
      ...identity,
      status: "executed",
      replacement_action_id: null,
      execution_id: receipt.execution_id!,
      receipt: {
        company_id: company,
        run_id: run,
        action_id: receipt.action_id,
        decision_id: receipt.decision_id!,
        execution_id: receipt.execution_id!,
        obligation_id: receipt.obligation_id,
        obligation_revision: receipt.executed_obligation_revision!,
        evidence_document_id: receipt.evidence_document_id,
        evidence_document_version_id: receipt.evidence_document_version_id,
        completed_by: receipt.decided_by!,
        executed_at: receipt.executed_at!.replace("+00:00", "Z"),
      },
    };
  }
  if (receipt.status === "edited") {
    return {
      ...identity,
      status: "edited",
      replacement_action_id: receipt.replacement_action_id!,
      execution_id: null,
    };
  }
  if (receipt.status !== "rejected" && receipt.status !== "expired")
    throw new Error();
  return {
    ...identity,
    status: receipt.status,
    replacement_action_id: null,
    execution_id: null,
  };
}

function fixture(actions = [action()]) {
  const root = actions[0];
  const binding = {
    run: {
      companyId: company,
      userId: actor,
      membershipId: member,
      membershipUpdatedAt: memberVersion,
      kind: "interactive",
      task: "compliance_close",
      workspace: "compliance",
    },
    runId: run,
    requestId: request,
  } as const;
  const projection: Projection = {
    revision: 20,
    kind: "closure",
    complete: false,
    request: {
      version: 1,
      binding,
      command: {
        task: "compliance_close",
        obligationId: obligation,
        obligationRevision: 7,
        evidence: {
          document_id: root.evidence_document_id,
          document_version_id: root.evidence_document_version_id,
        },
      },
    },
    proposal: {
      company_id: company,
      run_id: run,
      requestId: request,
      actor_id: actor,
      membership_id: member,
      membership_updated_at: "2026-01-01T00:00:00.123456+00:00",
      action_id: root.action_id,
      effect: root.effect,
      obligation_id: obligation,
      obligation_revision: 7,
      evidence_document_id: root.evidence_document_id,
      evidence_document_version_id: root.evidence_document_version_id,
      proposed_at: root.proposed_at.replace("+00:00", "Z"),
      expires_at: root.expires_at.replace("+00:00", "Z"),
    },
    pause: {
      taskId: uuid(8),
      checkpointId: uuid(9),
      interruptId: "private-interrupt",
    },
    decisionId: undefined,
    outcome: undefined,
  };
  const reply = {
    company_id: company,
    run_id: run,
    request_id: request,
    actions,
  };
  const readReceipts = vi.fn(async () => JSON.stringify(reply));
  const controller = new AbortController();
  const input: Input = {
    registration: { binding, originalSessionId: uuid(10) },
    recovery: {
      revision: 20,
      runStatus: "running",
      projection,
      replacementOutputs: [],
    },
    viewerClaims: {
      sub: actor,
      role: "authenticated",
      is_anonymous: false,
      session_id: uuid(11),
      exp: Math.floor(Date.now() / 1000) + 60,
    },
    readReceipts,
    signal: controller.signal,
  };
  const verify = () => verifyClosureHistoryReceipts(input);
  const deny = () =>
    expect(verify()).rejects.toThrow(/^AGENT_HISTORY_ACTIONS_INVALID$/u);
  function saveReplacement(saved: Outcome, sequence: number) {
    input.recovery.replacementOutputs.push({
      rootActionId: root.action_id,
      reference: {
        purpose: "output",
        payloadId: uuid(900 + sequence),
        sequence,
      },
      outcome: saved,
    });
  }
  return {
    input,
    projection,
    reply,
    readReceipts,
    controller,
    verify,
    deny,
    saveReplacement,
  };
}

function editedChain() {
  const child = action(
    1,
    decided(1, "2026-01-02T02:00:00.123456+00:00", {
      proposed_at: edited,
      expires_at: childExpiry,
      decision: "approve",
      job_status: "succeeded",
      status: "executed",
      execution_id: uuid(801),
      executed_at: "2026-01-02T03:00:00.123456+00:00",
      executed_obligation_revision: 8,
    }),
  );
  const root = action(
    0,
    decided(0, edited, {
      decision: "edit",
      status: "edited",
      replacement_action_id: child.action_id,
    }),
  );
  return [root, child];
}

describe("private closure history receipts", () => {
  it("binds the exact lookup to the returning viewer and root", async () => {
    const f = fixture();
    const result = await f.verify();
    expect(result).toEqual({
      revision: 20,
      actions: [{ receipt: f.reply.actions[0], journalOutcome: null }],
      graph: { paused: true, decisionSaved: false, complete: false },
    });
    expect(f.readReceipts).toHaveBeenCalledExactlyOnceWith(
      {
        p_company_id: company,
        p_actor_id: actor,
        p_membership_id: member,
        p_membership_updated_at: memberVersion,
        p_run_id: run,
        p_request_id: request,
        p_action_id: uuid(100),
        p_obligation_id: obligation,
        p_obligation_revision: 7,
        p_evidence_document_id: uuid(200),
        p_evidence_document_version_id: uuid(300),
        p_verified_claims: f.input.viewerClaims,
      },
      expect.any(AbortSignal),
      64 * 1024,
    );
    for (const privateValue of [
      uuid(8),
      uuid(9),
      uuid(10),
      uuid(11),
      "private-interrupt",
    ]) {
      expect(JSON.stringify(result)).not.toContain(privateValue);
    }
  });

  it("does not read receipts before a proposal exists", async () => {
    const f = fixture();
    f.projection.proposal = undefined;
    f.projection.pause = undefined;
    await expect(f.verify()).resolves.toBeUndefined();
    expect(f.readReceipts).not.toHaveBeenCalled();
  });

  it("separates a rejection from graph and queue progress", async () => {
    const root = action(
      0,
      decided(0, edited, { decision: "reject", status: "rejected" }),
    );
    const f = fixture([root]);
    f.projection.decisionId = root.decision_id!;
    await expect(f.verify()).resolves.toMatchObject({
      actions: [
        {
          receipt: { status: "rejected", job_status: "queued" },
          journalOutcome: null,
        },
      ],
      graph: { paused: false, decisionSaved: true, complete: false },
    });
    f.projection.outcome = outcome(root);
    f.projection.complete = true;
    await expect(f.verify()).resolves.toMatchObject({
      actions: [{ journalOutcome: "rejected" }],
      graph: { complete: true },
    });
    f.projection.decisionId = uuid(999);
    f.projection.outcome = undefined;
    f.projection.complete = false;
    await f.deny();
  });

  it("requires a complete graph and outcome for a succeeded root job", async () => {
    const root = action(
      0,
      decided(0, edited, {
        decision: "reject",
        status: "rejected",
        job_status: "succeeded",
      }),
    );
    const f = fixture([root]);
    await f.deny();
    f.projection.decisionId = root.decision_id!;
    f.projection.outcome = outcome(root);
    await f.deny();
    f.projection.complete = true;
    await expect(f.verify()).resolves.toMatchObject({
      actions: [
        {
          receipt: { job_status: "succeeded" },
          journalOutcome: "rejected",
        },
      ],
      graph: { complete: true },
    });
  });

  it("requires the exact saved T26 receipt for a root effect", async () => {
    const root = action(
      0,
      decided(0, edited, {
        decision: "approve",
        status: "executed",
        job_status: "leased",
        execution_id: uuid(800),
        executed_at: edited,
        executed_obligation_revision: 8,
      }),
    );
    const f = fixture([root]);
    await f.deny();
    f.projection.decisionId = root.decision_id!;
    f.projection.outcome = outcome(root);
    await expect(f.verify()).resolves.toMatchObject({
      actions: [
        {
          receipt: { status: "executed", job_status: "leased" },
          journalOutcome: "executed",
        },
      ],
      graph: { complete: false },
    });
  });

  it("binds an executed replacement before the root resumes", async () => {
    const [root, child] = editedChain();
    const f = fixture([root, child]);
    await f.deny();
    f.saveReplacement(outcome(child), 8);
    await expect(f.verify()).resolves.toMatchObject({
      actions: [
        {
          receipt: { status: "edited", job_status: "queued" },
          journalOutcome: null,
        },
        {
          receipt: { status: "executed", job_status: "succeeded" },
          journalOutcome: "executed",
        },
      ],
      graph: { paused: true, complete: false },
    });
    f.projection.decisionId = root.decision_id!;
    f.projection.outcome = outcome(root);
    f.projection.complete = true;
    await expect(f.verify()).resolves.toMatchObject({
      actions: [{ journalOutcome: "edited" }, { journalOutcome: "executed" }],
      graph: { paused: false, complete: true },
    });
  });

  it("requires the saved rejection for a succeeded replacement job", async () => {
    const [root] = editedChain();
    const child = action(
      1,
      decided(1, "2026-01-02T02:00:00.123456+00:00", {
        proposed_at: edited,
        expires_at: childExpiry,
        decision: "reject",
        status: "rejected",
      }),
    );
    const f = fixture([root, child]);
    await expect(f.verify()).resolves.toMatchObject({
      actions: [{ journalOutcome: null }, { journalOutcome: null }],
      graph: { paused: true, complete: false },
    });
    child.job_status = "succeeded";
    await f.deny();
    f.saveReplacement(outcome(child), 8);
    await expect(f.verify()).resolves.toMatchObject({
      actions: [
        {
          receipt: { status: "edited", job_status: "queued" },
          journalOutcome: null,
        },
        {
          receipt: { status: "rejected", job_status: "succeeded" },
          journalOutcome: "rejected",
        },
      ],
      graph: { paused: true, complete: false },
    });
  });

  it("matches replacement outputs out of order at the limit", async () => {
    const actions = Array.from({ length: 32 }, (_, index) =>
      index < 31
        ? action(
            index,
            decided(index, proposed, {
              decision: "edit",
              status: "edited",
              replacement_action_id: uuid(101 + index),
            }),
          )
        : action(index),
    );
    const f = fixture(actions);
    f.saveReplacement(outcome(actions[4]), 10);
    f.saveReplacement(outcome(actions[2]), 11);
    const result = await f.verify();
    expect(result?.actions).toHaveLength(32);
    expect(result?.actions[2].journalOutcome).toBe("edited");
    expect(result?.actions[4].journalOutcome).toBe("edited");
    expect(result?.actions[31].receipt.status).toBe("pending");

    Object.assign(
      actions[31],
      decided(31, proposed, {
        decision: "edit",
        status: "edited",
        replacement_action_id: uuid(132),
      }),
    );
    actions.push(action(32));
    await f.deny();
  });

  it("preserves approval expiry and later cancellation", async () => {
    const root = action(
      0,
      decided(0, edited, { decision: "approve", status: "approved" }),
    );
    const f = fixture([root]);
    await expect(f.verify()).resolves.toMatchObject({
      actions: [{ receipt: { status: "approved" }, journalOutcome: null }],
    });
    root.status = "expired";
    await expect(f.verify()).resolves.toMatchObject({
      actions: [{ receipt: { status: "expired" }, journalOutcome: null }],
    });
    f.projection.decisionId = root.decision_id!;
    f.projection.outcome = outcome(root);
    root.status = "cancelled";
    root.job_status = "cancelled";
    f.input.recovery.runStatus = "cancelled";
    await expect(f.verify()).resolves.toMatchObject({
      actions: [
        {
          receipt: { status: "cancelled", execution_id: null },
          journalOutcome: "expired",
        },
      ],
    });
  });

  it("requires matching receipt status when the recovered run was cancelled", async () => {
    const root = action();
    const f = fixture([root]);
    f.input.recovery.runStatus = "cancelled";
    await f.deny();
    root.status = "cancelled";
    await expect(f.verify()).resolves.toMatchObject({
      actions: [
        {
          receipt: { status: "cancelled", decision_id: null, job_id: null },
          journalOutcome: null,
        },
      ],
    });
  });

  it("accepts a cancelled continuation while the run is still running", async () => {
    const root = action(
      0,
      decided(0, edited, {
        decision: "approve",
        status: "cancelled",
        job_status: "cancelled",
      }),
    );
    const f = fixture([root]);
    await expect(f.verify()).resolves.toMatchObject({
      actions: [
        {
          receipt: { status: "cancelled", job_status: "cancelled" },
          journalOutcome: null,
        },
      ],
    });
    root.status = "expired";
    await f.deny();
  });

  it("withholds cancellation without evidence in the run or continuation", async () => {
    const f = fixture([action(0, { status: "cancelled" })]);
    f.input.recovery.runStatus = "queued";
    await f.deny();
    f.input.recovery.runStatus = "running";
    await f.deny();
    Object.assign(
      f.reply.actions[0],
      decided(0, edited, { decision: "approve" }),
    );
    await f.deny();
  });

  it.each(["expired", "unavailable"] as const)(
    "preserves %s without inventing a decision",
    async (status) => {
      const f = fixture([action(0, { status })]);
      await expect(f.verify()).resolves.toMatchObject({
        actions: [
          {
            receipt: { status, decision_id: null, job_id: null },
            journalOutcome: null,
          },
        ],
      });
    },
  );

  it("denies a different viewer, grant version or command", async () => {
    const f = fixture();
    f.input.viewerClaims.sub = uuid(999);
    await f.deny();
    f.input.viewerClaims.sub = actor;
    const original = f.input.registration;
    f.input.registration = {
      ...f.input.registration,
      binding: {
        ...f.input.registration.binding,
        run: {
          ...f.input.registration.binding.run,
          membershipUpdatedAt: "2026-01-01T00:00:00.123457Z",
        },
      },
    };
    await f.deny();
    f.input.registration = original;
    const { command } = f.projection.request;
    if (command.task !== "compliance_close") throw new Error();
    command.evidence.document_version_id = uuid(999);
    await f.deny();
    expect(f.readReceipts).not.toHaveBeenCalled();
  });

  it.each(["company_id", "run_id", "request_id"] as const)(
    "withholds a foreign %s",
    async (field) => {
      const f = fixture();
      f.reply[field] = uuid(999);
      await f.deny();
    },
  );

  it.each([
    { action_id: uuid(999) },
    { obligation_revision: 6 },
    { proposed_at: "2026-01-02T00:00:00.123457+00:00" },
    { expires_at: "2026-01-03T00:00:00.123457+00:00" },
    { evidence_document_id: uuid(999) },
    { evidence_document_version_id: uuid(999) },
    { status: "executed" },
  ] satisfies Partial<ActionReceipt>[])(
    "withholds a forged proposal field %j",
    async (changes) => {
      const f = fixture();
      Object.assign(f.reply.actions[0], changes);
      await f.deny();
    },
  );

  it.each([
    { action_id: uuid(999) },
    { obligation_id: uuid(999) },
    { proposed_at: "2026-01-02T01:00:00.123458+00:00" },
    { evidence_document_version_id: uuid(300) },
    { evidence_document_id: uuid(299) },
    { reviewed_at: "2026-01-02T01:00:00.123456+00:00" },
    { decided_at: childExpiry },
    { executed_at: childExpiry },
    { executed_obligation_revision: 7 },
    { status: "approved" },
    { job_status: null },
    { job_id: uuid(700) },
    { decision_id: uuid(500) },
    { review_id: uuid(400) },
  ] satisfies Partial<ActionReceipt>[])(
    "withholds a substituted child field %j",
    async (changes) => {
      const [root, child] = editedChain();
      const f = fixture([root, child]);
      f.saveReplacement(outcome(child), 8);
      Object.assign(child, changes);
      await f.deny();
    },
  );

  it("withholds truncated chains and unmatched outcomes", async () => {
    const [root, child] = editedChain();
    const truncated = fixture([root]);
    await truncated.deny();
    const f = fixture([root, child]);
    const saved = outcome(child);
    f.saveReplacement({ ...saved, action_id: uuid(999) }, 8);
    await f.deny();
    f.input.recovery.replacementOutputs.length = 0;
    f.saveReplacement(saved, 8);
    f.saveReplacement(saved, 9);
    await f.deny();
  });

  it("compares execution evidence at full timestamp precision", async () => {
    const [root, child] = editedChain();
    const f = fixture([root, child]);
    const saved = outcome(child);
    if (saved.status !== "executed") throw new Error();
    saved.receipt.executed_at = "2026-01-02T03:00:00.123457Z";
    f.saveReplacement(saved, 8);
    await f.deny();
  });

  it("withholds malformed and oversized replies", async () => {
    const f = fixture();
    const original = JSON.stringify(f.reply);
    for (const body of [
      "null",
      "[{}]",
      '{"actions":[]}',
      '{"company_id":"duplicate",' + original.slice(1),
      original.replace('"obligation_revision":7', '"obligation_revision":7.0'),
      original.replace('"actions":[', '"session_id":"private","actions":['),
      " ".repeat(64 * 1024 + 1),
    ]) {
      f.readReceipts.mockResolvedValueOnce(body);
      await f.deny();
    }
    f.readReceipts.mockRejectedValueOnce(new Error("private response"));
    await f.deny();
  });

  it("rechecks cancellation and bearer expiry after the read", async () => {
    const aborted = fixture();
    aborted.readReceipts.mockImplementationOnce(async () => {
      aborted.controller.abort(new Error("private cancellation"));
      return JSON.stringify(aborted.reply);
    });
    await expect(aborted.verify()).rejects.toThrow(
      /^AGENT_HISTORY_CANCELLED$/u,
    );

    const expired = fixture();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      expired.readReceipts.mockImplementationOnce(async () => {
        clock.mockReturnValue(expired.input.viewerClaims.exp * 1000);
        return JSON.stringify(expired.reply);
      });
      await expired.deny();
    } finally {
      clock.mockRestore();
    }
  });
});
