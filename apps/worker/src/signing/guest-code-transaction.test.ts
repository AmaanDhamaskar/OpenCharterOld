import { setImmediate } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { createGuestCodeTransaction } from "./guest-code-transaction.ts";
import {
  PgFixture,
  command,
  cString,
  diagnostic,
  frame,
  int16,
  int32,
  projectedText,
  ready,
  simpleQuery,
  startup,
} from "./pg-driver.fixture.ts";
import { createSyntheticGuestTransport } from "./signing-pg-transaction.ts";
import type { SyntheticGuestConnection } from "./signing-pg-transaction.ts";

const scope = {
  companyId: "00000000-0000-4000-8000-000000000001",
  envelopeId: "00000000-0000-4000-8000-000000000002",
  reviewRevisionId: "00000000-0000-4000-8000-000000000003",
  assignmentId: "00000000-0000-4000-8000-000000000004",
  purpose: "sign",
  attemptId: null,
};
const challengeId = "00000000-0000-4000-8000-000000000005";
const continuation = "00000000-0000-4000-8000-000000000006";
const sessionId = "00000000-0000-4000-8000-000000000007";
const encodedVerifier = Buffer.alloc(32, 0xff).toString("base64url");
const begin = "BEGIN ISOLATION LEVEL READ COMMITTED";
const prepare =
  "SELECT pg_catalog.replace(pg_catalog.encode(signing_private.prepare_guest_code($1::bytea), 'base64'), pg_catalog.chr(10), '')::text AS frame";
const finish =
  "SELECT pg_catalog.replace(pg_catalog.encode(signing_private.finish_guest_code($1::bytea), 'base64'), pg_catalog.chr(10), '')::text AS frame";

function checked(
  transport: SyntheticGuestConnection["transport"],
): SyntheticGuestConnection {
  return {
    transport,
    startup: "qualified-synthetic",
    role: "qualified-guest-code",
  };
}

function expectedBind(sql: string, value: object) {
  const bytes = Buffer.from(JSON.stringify(value), "utf8");
  return [
    frame("P", cString(""), cString(sql), int16(0)),
    frame(
      "B",
      int16(0),
      int16(1),
      int16(1),
      int16(1),
      int32(bytes.length),
      bytes,
      int16(1),
      int16(0),
    ),
    frame("D", cString("P")),
    frame("E", cString(""), int32(0)),
    frame("S"),
  ];
}

function project(value: object) {
  return projectedText(Buffer.from(JSON.stringify(value)).toString("base64"));
}

function selected(fields: Buffer[]) {
  return [frame("1"), frame("2"), ...fields, command("SELECT 1"), ready("T")];
}

function startFlow(
  options: {
    compare?: Parameters<typeof createGuestCodeTransaction>[1];
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {},
) {
  const wire = createSyntheticGuestTransport();
  const now = Date.now();
  const expected = {
    scope,
    challengeId,
    keyVersion: 1,
    expiresAt: now + 8_000,
  };
  const comparison = vi.fn(
    options.compare ?? (() => ({ verdict: "unequal" as const })),
  );
  const operation = createGuestCodeTransaction(
    { ...expected, operationDeadlineAt: now + (options.timeoutMs ?? 6_000) },
    comparison,
  );
  if (!operation) throw new Error("Fixture operation refused");
  const { operationId } = operation;

  const projection = {
    ...expected,
    operationId,
    continuation,
    invitationVerifier: encodedVerifier,
    verifier: encodedVerifier,
    checkedAt: now,
    deadlineAt: now + 7_000,
    sessionDeadlineAt: now + 20_000,
  };

  wire.expectWrite(
    startup(
      "user",
      "fixture",
      "database",
      "fixture",
      "application_name",
      "fixture",
      "replication",
      "false",
      "options",
      "-c TimeZone=UTC",
      "client_encoding",
      "UTF8",
    ),
  );

  let visible = false;
  const done = operation.run(checked(wire), options.signal).then((result) => {
    visible = true;
    return result;
  });

  async function replyThen(response: Buffer[], next: Buffer[]) {
    wire.reply(...response);
    wire.expectWrite(...next);
    await setImmediate();
    wire.assertWritten();
  }

  return {
    wire,
    now,
    compared: () => comparison.mock.calls.length,
    visible: () => visible,
    projection,
    operation,
    done,
    async preparing() {
      await setImmediate();
      await replyThen([frame("R", int32(0)), ready("I")], [simpleQuery(begin)]);
      await replyThen(
        [command("BEGIN"), ready("T")],
        expectedBind(prepare, { ...expected, operationId }),
      );
    },
    async finishing(verdict: Verdict = { verdict: "unequal" }) {
      await this.preparing();
      await replyThen(
        selected(project(projection)),
        expectedBind(finish, { operationId, continuation, ...verdict }),
      );
    },
    async committing() {
      await this.finishing();
      await replyThen(
        selected(project({ operationId, outcome: "metered_denial" })),
        [simpleQuery("COMMIT")],
      );
    },
    replyThen,
  };
}

type Flow = ReturnType<typeof startFlow>;
type Verdict = { verdict: "unequal" } | { verdict: "equal"; session: object };

async function redactedResult(
  flow: Flow,
  expected: {
    status: "committed" | "rolled_back" | "refused" | "commit_unknown";
    outcome?: "metered_denial" | "session_created";
  },
) {
  const result = await flow.done.catch(() => undefined);
  expect(JSON.stringify(result) === JSON.stringify(expected)).toBe(true);
  expect(flow.wire.destroyed).toBe(true);
  flow.wire.assertWritten();
}

async function rollBack(flow: Flow, replies: Buffer[]) {
  await flow.replyThen(replies, [simpleQuery("ROLLBACK")]);
  flow.wire.reply(command("ROLLBACK"), ready("I"));
  await redactedResult(flow, { status: "rolled_back" });
}

describe("private guest code transaction", () => {
  it("waits for a confirmed commit before returning a denial", async () => {
    const flow = startFlow();
    await flow.committing();
    flow.wire.reply(diagnostic("N", "00000"), command("COMMIT"));
    await setImmediate();
    expect(flow.visible()).toBe(false);
    expect(flow.compared()).toBe(1);

    flow.wire.reply(ready("I"));
    await redactedResult(flow, {
      status: "committed",
      outcome: "metered_denial",
    });
  });

  it("binds the verified session and returns its fixed outcome", async () => {
    const session = {
      id: sessionId,
      expiresAt: Date.now() + 10_000,
      verifier: encodedVerifier,
    };
    const verdict = { verdict: "equal", session } as const;
    let sameLockedContext = false;
    const flow: Flow = startFlow({
      compare: (locked) => {
        sameLockedContext =
          locked.challengeId === challengeId &&
          locked.invitationVerifier === encodedVerifier &&
          locked.verifier === encodedVerifier &&
          locked.scope.companyId === scope.companyId &&
          locked.keyVersion === 1 &&
          locked.checkedAt === flow.now &&
          !Object.hasOwn(locked, "continuation");
        return verdict;
      },
    });
    await flow.finishing(verdict);
    expect(sameLockedContext).toBe(true);
    await flow.replyThen(
      selected(
        project({
          operationId: flow.operation.operationId,
          outcome: "session_created",
        }),
      ),
      [simpleQuery("COMMIT")],
    );
    flow.wire.reply(command("COMMIT"), ready("I"));
    await redactedResult(flow, {
      status: "committed",
      outcome: "session_created",
    });
  });

  it("requires startup and role qualification before connecting", async () => {
    for (const absent of ["startup", "role"] as const) {
      const wire = createSyntheticGuestTransport();
      const operation = createGuestCodeTransaction(
        {
          scope,
          challengeId,
          keyVersion: 1,
          expiresAt: Date.now() + 8_000,
          operationDeadlineAt: Date.now() + 6_000,
        },
        () => ({ verdict: "unequal" }),
      );
      const evidence = { ...checked(wire), [absent]: undefined };
      const result = await operation?.run(evidence as SyntheticGuestConnection);
      expect(result?.status).toBe("refused");
      expect(wire.destroyed).toBe(true);
      wire.assertWritten();
    }
  });

  it("refuses an unowned stream before connect", async () => {
    const wire = new PgFixture();
    const connect = vi.spyOn(wire, "connect");
    const operation = createGuestCodeTransaction(
      {
        scope,
        challengeId,
        keyVersion: 1,
        expiresAt: Date.now() + 8_000,
        operationDeadlineAt: Date.now() + 6_000,
      },
      () => ({ verdict: "unequal" }),
    );
    try {
      const result = await operation?.run(checked(wire));
      expect(result).toEqual({ status: "refused" });
      expect(connect).not.toHaveBeenCalled();
      expect(wire.destroyed).toBe(false);
      wire.assertWritten();
    } finally {
      wire.destroy();
    }
  });

  it("bounds the total fixture reply bytes across multiple batches", () => {
    const wire = createSyntheticGuestTransport();
    try {
      const batch = Buffer.alloc(2_048);
      for (let index = 0; index < 4; index += 1) wire.reply(batch);
      expect(() => wire.reply(Buffer.alloc(1))).toThrow(
        "Fixture transcript limit exceeded",
      );
    } finally {
      wire.destroy();
    }
  });

  it("rejects invalid request scope before creating an operation", () => {
    const invalid = createGuestCodeTransaction(
      {
        scope: { ...scope, purpose: "final-confirmation" },
        challengeId,
        keyVersion: 1,
        expiresAt: Date.now() + 8_000,
        operationDeadlineAt: Date.now() + 6_000,
      },
      () => ({ verdict: "unequal" }),
    );
    expect(invalid === undefined).toBe(true);
  });

  it("refuses an invalid startup status before any bind", async () => {
    const flow = startFlow();
    await setImmediate();
    flow.wire.reply(frame("R", int32(0)), ready("T"));
    await redactedResult(flow, { status: "refused" });
  });

  it.each([
    "invalid Base64",
    "invalid UTF-8",
    "oversize",
    "extra row",
    "extra description",
    "extra command",
    "wrong identity",
    "wrong verifier",
    "expired projection",
  ])("rolls back prepare with %s before comparison", async (condition) => {
    const flow = startFlow();
    await flow.preparing();
    const frameParts = project(flow.projection);

    let response: Buffer[];
    switch (condition) {
      case "invalid Base64":
        response = selected(projectedText("AA==="));
        break;
      case "invalid UTF-8":
        response = selected(projectedText("/w=="));
        break;
      case "oversize":
        response = selected(projectedText("A".repeat(1028)));
        break;
      case "extra row":
        response = selected([...frameParts, frameParts[1]]);
        break;
      case "extra description":
        response = selected([frameParts[0], ...frameParts]);
        break;
      case "extra command":
        response = [
          ...selected(frameParts).slice(0, -1),
          command("SELECT 1"),
          ready("T"),
        ];
        break;
      case "wrong identity":
        response = selected(
          project({ ...flow.projection, challengeId: sessionId }),
        );
        break;
      case "wrong verifier":
        response = selected(
          project({ ...flow.projection, verifier: "a".repeat(43) }),
        );
        break;
      default:
        response = selected(
          project({ ...flow.projection, deadlineAt: flow.now }),
        );
    }
    await rollBack(flow, response);
    expect(flow.compared()).toBe(0);
  });

  it.each(["prepare", "finish"])(
    "waits for the failed %s boundary and rolls back without diagnostics",
    async (phase) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const flow = startFlow();
        if (phase === "prepare") await flow.preparing();
        else await flow.finishing();

        flow.wire.reply(diagnostic("E", "23514"));
        await setImmediate();
        expect(flow.visible()).toBe(false);
        flow.wire.assertWritten();

        await rollBack(flow, [ready("E")]);
        expect(
          log.mock.calls.length +
            warn.mock.calls.length +
            error.mock.calls.length,
        ).toBe(0);
      } finally {
        log.mockRestore();
        warn.mockRestore();
        error.mockRestore();
      }
    },
  );

  it.each(["mismatched outcome", "extra field"])(
    "rolls back when finish returns a %s",
    async (condition) => {
      const flow = startFlow();
      await flow.finishing();
      const response = {
        operationId: flow.operation.operationId,
        outcome:
          condition === "mismatched outcome"
            ? "session_created"
            : "metered_denial",
        ...(condition === "extra field" ? { omitted: encodedVerifier } : {}),
      };
      await rollBack(flow, selected(project(response)));
    },
  );

  it.each(["rejected", "error", "cancellation", "overrun"])(
    "rolls back after comparison %s without finishing",
    async (failure) => {
      const controller = new AbortController();
      const flow = startFlow({
        signal: controller.signal,
        compare: () => {
          if (failure === "error") throw new Error("Synthetic private cause");
          if (failure === "rejected") return { verdict: "rejected" };
          if (failure === "cancellation") controller.abort("Synthetic cause");
          if (failure === "overrun") {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 510);
          }
          return { verdict: "unequal" };
        },
      });
      await flow.preparing();
      await rollBack(flow, selected(project(flow.projection)));
      expect(flow.compared()).toBe(1);
    },
  );

  it("rolls back when readiness misses the projection cutoff", async () => {
    const realNow = performance.now.bind(performance);
    const clock = vi.spyOn(performance, "now");
    try {
      const flow = startFlow();
      await flow.preparing();
      flow.wire.reply(frame("1"), frame("2"), ...project(flow.projection));
      await setImmediate();
      expect(flow.compared()).toBe(0);
      expect(flow.visible()).toBe(false);

      clock.mockImplementation(() => realNow() + 501);
      await rollBack(flow, [command("SELECT 1"), ready("T")]);
      expect(flow.compared()).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("rolls back when finish dispatch expires after comparison", async () => {
    const realNow = performance.now.bind(performance);
    const clock = vi.spyOn(performance, "now");
    try {
      const flow = startFlow({
        compare: () => {
          // Pass the comparison check, then expire the dispatch window.
          clock
            .mockReturnValueOnce(realNow())
            .mockImplementation(() => realNow() + 501);
          return { verdict: "unequal" };
        },
      });
      await flow.preparing();
      await rollBack(flow, selected(project(flow.projection)));
      expect(flow.compared()).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it("remains a refusal when precommit rollback is unconfirmed", async () => {
    const flow = startFlow({ compare: () => ({ verdict: "rejected" }) });
    await flow.preparing();
    await flow.replyThen(selected(project(flow.projection)), [
      simpleQuery("ROLLBACK"),
    ]);
    flow.wire.reply(command("ROLLBACK"), ready("T"));
    await redactedResult(flow, { status: "refused" });
  });

  it.each(["timeout", "abort", "disconnect"])(
    "closes an unsynchronized transaction on precommit %s",
    async (failure) => {
      const controller = new AbortController();
      const flow = startFlow({ signal: controller.signal, timeoutMs: 650 });
      await flow.finishing();
      if (failure === "abort") controller.abort("Synthetic cause");
      if (failure === "disconnect") flow.wire.destroy();

      await redactedResult(flow, { status: "refused" });
    },
  );

  it.each(["prepare", "commit"])(
    "closes and redacts a malformed frame during %s",
    async (phase) => {
      const flow = startFlow();
      if (phase === "prepare") await flow.preparing();
      else await flow.committing();

      // The pinned driver throws while parsing a negative DataRow field count.
      const malformed = frame("D", int16(-1));
      if (phase === "prepare") flow.wire.reply(malformed);
      else flow.wire.reply(command("COMMIT"), malformed);

      await redactedResult(flow, {
        status: phase === "prepare" ? "refused" : "commit_unknown",
      });
      expect(flow.compared()).toBe(phase === "prepare" ? 0 : 1);
    },
  );

  it("recognizes an exact rollback tag at the commit boundary", async () => {
    const flow = startFlow();
    await flow.committing();
    flow.wire.reply(command("ROLLBACK"), ready("I"));
    await redactedResult(flow, { status: "rolled_back" });
  });

  it.each(["confirmed", "unconfirmed"])(
    "preserves a %s commit outcome when teardown throws",
    async (confirmation) => {
      const controller = new AbortController();
      const flow = startFlow({ signal: controller.signal });
      await flow.committing();

      const destroy = PgFixture.prototype.destroy;
      const teardown = vi
        .spyOn(PgFixture.prototype, "destroy")
        .mockImplementationOnce(function (this: PgFixture) {
          destroy.call(this);
          throw new Error("Synthetic private cause");
        });
      try {
        const confirmed = confirmation === "confirmed";
        flow.wire.reply(command("COMMIT"), ...(confirmed ? [ready("I")] : []));
        if (!confirmed) controller.abort();
        await redactedResult(
          flow,
          confirmed
            ? { status: "committed", outcome: "metered_denial" }
            : { status: "commit_unknown" },
        );
        expect(teardown).toHaveBeenCalledTimes(1);
      } finally {
        teardown.mockRestore();
      }
    },
  );

  it.each([
    "timeout",
    "cancel",
    "disconnect before tag",
    "disconnect after tag",
    "error",
    "truncated tag",
    "duplicate tag",
    "duplicate readiness",
    "wrong state",
    "early readiness",
  ])(
    "requires receipt recovery after possible commit with %s",
    async (failure) => {
      const controller = new AbortController();
      const flow = startFlow({ signal: controller.signal, timeoutMs: 650 });
      await flow.committing();

      switch (failure) {
        case "timeout":
          flow.wire.reply(diagnostic("N", "00000"), command("COMMIT"));
          break;
        case "cancel":
          flow.wire.reply(command("COMMIT"));
          controller.abort("Synthetic cause");
          break;
        case "disconnect before tag":
          flow.wire.destroy();
          break;
        case "disconnect after tag":
          flow.wire.reply(command("COMMIT"));
          flow.wire.destroy();
          break;
        case "error":
          flow.wire.reply(diagnostic("E", "23514"), ready("I"));
          break;
        case "truncated tag":
          flow.wire.reply(command("COMMIT unexpected"), ready("I"));
          break;
        case "duplicate tag":
          flow.wire.reply(command("COMMIT"), command("COMMIT"), ready("I"));
          break;
        case "duplicate readiness":
          flow.wire.reply(command("COMMIT"), ready("I"), ready("I"));
          break;
        case "wrong state":
          flow.wire.reply(command("COMMIT"), ready("T"));
          break;
        default:
          flow.wire.reply(ready("I"), command("COMMIT"));
      }

      await redactedResult(flow, { status: "commit_unknown" });
      const replacement = createSyntheticGuestTransport();
      try {
        const retry = await flow.operation.run(checked(replacement));
        expect(retry.status).toBe("refused");
        replacement.assertWritten();
      } finally {
        replacement.destroy();
      }
    },
  );
});
