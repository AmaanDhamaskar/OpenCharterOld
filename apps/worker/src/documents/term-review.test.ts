import { decideResponseSchema, reviewResponseSchema } from "@opencharter/core";
import { describe, expect, it, vi } from "vitest";
import { openTermDecisionPayload } from "./term-decision-payloads.ts";
import {
  createdAt,
  decideRequest,
  otherId,
  pages,
  procedures,
  proposals,
  reviewRequest,
  setup,
  source,
  submissionId,
  userId,
} from "./term-review-fixtures.ts";

vi.mock("../../../../packages/core/src/agent-startup-env.ts", () => ({
  readAgentStartupEnvironment: () => Buffer.alloc(0),
}));

async function expectFailure(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe("");
}

describe("worker term review", () => {
  it("reads only the exact historical version under current authority", async () => {
    const f = await setup();
    f.access.current = false;
    const decision = f.storeDismissal(otherId);

    const response = await f.post("review", reviewRequest);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(reviewResponseSchema.parse(await response.json())).toEqual({
      ...source,
      userId,
      page: 2,
      isCurrent: false,
      hasPdf: true,
      status: "ready",
      pageCount: 2,
      proposalCount: 1,
      pageText: pages[1].text,
      proposals,
      decisions: [decision],
    });
    expect(
      f.calls.map(({ procedure, args }) => [procedure, args.p_derivative]),
    ).toEqual([
      [procedures.status, undefined],
      [procedures.derivative, "text"],
      [procedures.derivative, "suggestions"],
      [procedures.decisions, undefined],
    ]);
    for (const { args } of f.calls) {
      expect(args).toMatchObject({
        p_company_id: source.companyId,
        p_actor_id: userId,
        p_document_id: source.documentId,
        p_version_id: source.versionId,
      });
    }
    f.calls.length = 0;
    await expectFailure(await f.post("decide", decideRequest), 404);
    expect(f.calls.map(({ procedure }) => procedure)).toEqual([
      procedures.status,
    ]);
  });

  it("opens a current-only review after checking the head on both sides of the audited reads", async () => {
    const f = await setup();
    const decision = f.storeDismissal(otherId);
    f.intercept(({ procedure }, reply) =>
      procedure === procedures.derivative
        ? { ...reply, preferenceApplied: "tx=commit" }
        : undefined,
    );

    const response = await f.post("review", {
      ...reviewRequest,
      currentOnly: true,
    });
    expect(response.status).toBe(200);
    expect(reviewResponseSchema.parse(await response.json())).toMatchObject({
      isCurrent: true,
      pageText: pages[1].text,
      proposals,
      decisions: [decision],
    });
    expect(f.unwrapCompanyKey).toHaveBeenCalledTimes(3);
    expect(f.calls.map(({ procedure }) => procedure)).toEqual([
      procedures.status,
      procedures.derivative,
      procedures.derivative,
      procedures.decisions,
      procedures.status,
    ]);
  });

  it.each(["unconfigured", "mismatched"] as const)(
    "denies current-only reads with a %s gateway and permits historical review",
    async (gateway) => {
      const f = await setup(gateway);
      await expectFailure(
        await f.post("review", { ...reviewRequest, currentOnly: true }),
        503,
      );
      expect(f.requests).toEqual([]);
      expect(f.unwrapCompanyKey).not.toHaveBeenCalled();

      f.access.current = false;
      const response = await f.post("review", reviewRequest);
      expect(response.status).toBe(200);
      expect(reviewResponseSchema.parse(await response.json())).toMatchObject({
        isCurrent: false,
        pageText: pages[1].text,
      });
      expect(f.unwrapCompanyKey).toHaveBeenCalledTimes(3);
    },
  );

  it.each([
    ["text", 2],
    ["suggestions", 3],
    ["decisions", 4],
  ] as const)(
    "denies a rollback-marked %s receipt before any key unwrap",
    async (material, expectedCalls) => {
      const f = await setup();
      f.intercept(({ procedure, args }, reply) => {
        const matches =
          material === "decisions"
            ? procedure === procedures.decisions
            : procedure === procedures.derivative &&
              args.p_derivative === material;
        return matches
          ? { ...reply, preferenceApplied: "tx=rollback" }
          : undefined;
      });

      await expectFailure(
        await f.post("review", { ...reviewRequest, currentOnly: true }),
        503,
      );
      expect(f.calls).toHaveLength(expectedCalls);
      expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
    },
  );

  it("denies a current-only review when the head advances before the worker reads it", async () => {
    const f = await setup();
    f.access.current = false;
    await expectFailure(
      await f.post("review", { ...reviewRequest, currentOnly: true }),
      404,
    );
    expect(f.calls.map(({ procedure }) => procedure)).toEqual([
      procedures.status,
    ]);
  });

  it("denies a head advance during the audited reads before opening any ciphertext", async () => {
    const f = await setup();
    f.intercept(({ procedure }) => {
      if (procedure === procedures.decisions) f.access.current = false;
      return undefined;
    });

    await expectFailure(
      await f.post("review", { ...reviewRequest, currentOnly: true }),
      404,
    );
    expect(f.unwrapCompanyKey).not.toHaveBeenCalled();
    expect(f.calls.map(({ procedure }) => procedure)).toEqual([
      procedures.status,
      procedures.derivative,
      procedures.derivative,
      procedures.decisions,
      procedures.status,
    ]);
  });

  it.each(["queued", "unavailable", "failed", "empty"] as const)(
    "reports authorized %s without fetching content",
    async (status) => {
      const f = await setup();
      const empty = status === "empty";
      const counts = {
        page_count: empty ? 2 : null,
        proposal_count: empty ? 0 : null,
      };
      f.intercept((_call, { body }) => ({
        body: { ...body, ...counts, status, has_pdf: empty },
      }));
      const response = await f.post("review", reviewRequest);
      expect(response.status).toBe(200);
      expect(reviewResponseSchema.parse(await response.json())).toEqual({
        ...source,
        userId,
        page: 2,
        isCurrent: true,
        hasPdf: empty,
        status,
        pageCount: counts.page_count,
        proposalCount: counts.proposal_count,
        pageText: null,
        proposals: [],
        decisions: [],
      });
      await expectFailure(
        await f.post("review", { ...reviewRequest, currentOnly: true }),
        404,
      );
      await expectFailure(await f.post("decide", decideRequest), 404);
      expect(f.calls.map(({ procedure }) => procedure)).toEqual([
        procedures.status,
        procedures.status,
        procedures.status,
      ]);
    },
  );

  it.each(["documentId", "versionId"] as const)(
    "rejects altered %s and pages beyond the requested version",
    async (field) => {
      const f = await setup();
      await expectFailure(
        await f.post("review", { ...reviewRequest, [field]: otherId }),
        404,
      );
      await expectFailure(
        await f.post("decide", { ...decideRequest, [field]: otherId }),
        404,
      );
      await expectFailure(
        await f.post("review", { ...reviewRequest, page: 3 }),
        404,
      );
      await expectFailure(
        await f.post("decide", { ...decideRequest, proposalIndex: 1 }),
        404,
      );
      expect(
        f.calls.every(({ procedure }) => procedure === procedures.status),
      ).toBe(true);
    },
  );

  it("rejects unauthorized claims, revoked membership and denied evidence reads", async () => {
    const f = await setup();
    await expectFailure(
      await f.post("review", reviewRequest, { companyId: otherId, userId }),
      403,
    );
    await expectFailure(
      await f.post("decide", decideRequest, {
        companyId: source.companyId,
        userId: otherId,
      }),
      403,
    );
    f.access.member = false;
    await expectFailure(await f.post("review", reviewRequest), 403);
    expect(f.calls).toHaveLength(0);
    f.access.member = true;
    f.intercept(({ procedure }, fallback) => {
      if (procedure === procedures.status) f.access.authorized = false;
      return fallback;
    });
    await expectFailure(await f.post("decide", decideRequest), 403);
    expect(f.calls.map(({ procedure }) => procedure)).toEqual([
      procedures.status,
      procedures.derivative,
    ]);
  });

  it.each([
    ["company", procedures.status, { company_id: otherId }],
    ["document", procedures.derivative, { document_id: otherId }],
    ["version", procedures.decisions, { document_version_id: otherId }],
    ["purpose", procedures.derivative, { derivative: "suggestions" }],
    ["counts", procedures.derivative, { page_count: 3 }],
    [
      "status",
      procedures.derivative,
      { text_status: "scanned", proposal_count: 0 },
    ],
  ] as const)(
    "rejects mismatched %s in a receipt",
    async (_name, target, changes) => {
      const f = await setup();
      f.intercept(({ procedure }, { body }) =>
        procedure === target ? { body: { ...body, ...changes } } : undefined,
      );
      await expectFailure(await f.post("review", reviewRequest), 503);
    },
  );

  it("rejects unauthenticated ciphertext and authenticates spans on other pages before review or write", async () => {
    const f = await setup();
    f.envelopes.text = f.seal("text", pages, otherId);
    await expectFailure(await f.post("review", reviewRequest), 503);
    f.envelopes.text = f.seal("text", pages);
    f.envelopes.suggestions = f.seal(
      "suggestions",
      proposals.map((proposal) => ({
        ...proposal,
        source: { ...proposal.source, end: proposal.source.end - 1 },
      })),
    );
    await expectFailure(await f.post("review", reviewRequest), 503);
    await expectFailure(await f.post("decide", decideRequest), 503);
    expect(
      f.calls.some(({ procedure }) => procedure === procedures.write),
    ).toBe(false);
  });

  it("rejects a stored decision whose original evidence differs from the verified proposal", async () => {
    const f = await setup();
    f.storeDismissal(userId, { ...proposals[0], value: "USD 0" });
    await expectFailure(await f.post("review", reviewRequest), 503);
  });
});

describe("worker term decisions", () => {
  it.each([
    ["confirm", undefined, "USD 9007199254740993.0500"],
    ["correct", "USD 9007199254740994.0010", "USD 9007199254740994.0010"],
    ["dismiss", undefined, null],
  ] as const)(
    "seals and binds an explicit %s submission",
    async (action, correction, reviewedValue) => {
      const f = await setup();
      const request = {
        ...decideRequest,
        action,
        correction,
        submissionId: submissionId.toUpperCase(),
      };
      const response = await f.post("decide", request);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const receipt = decideResponseSchema.parse(await response.json());
      expect(receipt).toEqual({
        ...source,
        action,
        proposalIndex: 0,
        actorId: userId,
        submissionId,
        decisionId: expect.stringMatching(/^[a-f\d-]{36}$/u),
      });
      expect(receipt.decisionId).not.toBe(submissionId);
      expect(f.calls.map(({ procedure }) => procedure)).toEqual([
        procedures.status,
        procedures.derivative,
        procedures.derivative,
        procedures.write,
      ]);
      const { args } = f.calls[3];
      expect(Object.keys(args).sort()).toEqual([
        "p_action",
        "p_actor_id",
        "p_company_id",
        "p_decision_envelope",
        "p_decision_id",
        "p_document_id",
        "p_proposal_index",
        "p_version_id",
      ]);
      expect(args.p_decision_id).toBe(receipt.decisionId);
      expect(
        openTermDecisionPayload(
          f.companyKey,
          {
            ...source,
            purpose: "decision",
            action,
            decisionId: receipt.decisionId,
            proposalIndex: 0,
            actorId: userId,
          },
          proposals,
          args.p_decision_envelope,
        ),
      ).toEqual({ proposal: proposals[0], reviewedValue });

      await expectFailure(await f.post("decide", request), 409);
      const stored = reviewResponseSchema.parse(
        await (await f.post("review", reviewRequest)).json(),
      );
      expect(stored.decisions).toEqual([
        {
          decisionId: receipt.decisionId,
          proposalIndex: 0,
          action,
          actorId: userId,
          createdAt,
          reviewedValue,
        },
      ]);
    },
  );

  it("rejects client-supplied evidence and invalid corrections", async () => {
    const f = await setup();
    await expectFailure(
      await f.post("decide", { ...decideRequest, source: proposals[0].source }),
      400,
    );
    await expectFailure(
      await f.post("decide", {
        ...decideRequest,
        action: "correct",
        correction: "x".repeat(513),
      }),
      400,
    );
    expect(f.calls).toHaveLength(0);
    await expectFailure(
      await f.post("decide", {
        ...decideRequest,
        action: "correct",
        correction: "USD 1e6",
      }),
      400,
    );
    expect(
      f.calls.some(({ procedure }) => procedure === procedures.write),
    ).toBe(false);
  });

  it.each(["current", "canWrite"] as const)(
    "relies on the write-time %s check after audited reads",
    async (access) => {
      const f = await setup();
      f.intercept(({ procedure, args }) => {
        if (
          procedure === procedures.derivative &&
          args.p_derivative === "suggestions"
        )
          f.access[access] = false;
      });
      await expectFailure(await f.post("decide", decideRequest), 404);
      expect(
        f.calls.filter(({ procedure }) => procedure === procedures.write),
      ).toHaveLength(1);
      expect(f.records).toHaveLength(0);
    },
  );

  it.each([
    { decision_id: otherId },
    { actor_id: otherId },
    { action: "dismiss" },
    { proposal_index: 1 },
    { document_version_id: otherId },
  ])(
    "withholds the acknowledgement on a mismatched write receipt %#",
    async (changes) => {
      const f = await setup();
      f.intercept(({ procedure }, { body }) =>
        procedure === procedures.write
          ? { body: { ...body, ...changes } }
          : undefined,
      );
      await expectFailure(await f.post("decide", decideRequest), 503);
      expect(
        f.calls.filter(({ procedure }) => procedure === procedures.write),
      ).toHaveLength(1);
      expect(f.records).toHaveLength(1);
    },
  );
});
