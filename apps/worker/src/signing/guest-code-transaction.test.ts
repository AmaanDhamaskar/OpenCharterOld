import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { loadGuestBrowserBoundary } from "../../../../packages/signing/src/guest-browser/request-admission.ts";
import { loadGuestCredentials } from "../../../../packages/signing/src/guest-credentials.ts";
import { loadGuestProofs } from "../../../../packages/signing/src/guest-proofs/worker.ts";
import { respondToGuestVerification } from "../../../../packages/signing/src/guest-verification/response.ts";
import type {
  Claim,
  Pending,
  VerificationAdapter,
} from "../../../../packages/signing/src/guest-verification/worker-contracts.ts";
import { loadGuestVerificationWorker } from "../../../../packages/signing/src/guest-verification/worker.ts";
import { createSyntheticGuestReceiptRecovery } from "./guest-code-recovery.ts";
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
import {
  createSyntheticGuestTransport,
  openSyntheticGuestConnection,
} from "./signing-pg-transaction.ts";
import type { SyntheticGuestConnection } from "./signing-pg-transaction.ts";
import {
  syntheticGuestRecoveryTarget,
  syntheticGuestTarget,
} from "./signing-session-profile.ts";
import type { SyntheticGuestQualification } from "./signing-session-profile.ts";

const countComparison = vi.hoisted(() => vi.fn());

vi.mock(
  import("../../../../packages/signing/src/guest-credentials.ts"),
  async (load) => {
    const actual = await load();
    return {
      ...actual,
      loadGuestCredentials(version?: number) {
        const credentials = actual.loadGuestCredentials(version);
        return {
          ...credentials,
          compareCode(...args: Parameters<typeof credentials.compareCode>) {
            countComparison();
            return credentials.compareCode(...args);
          },
        };
      },
    };
  },
);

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

const backendPid = 4321;
const profileIdentity = {
  backend: backendPid,
  database: "fixture",
  login: "fixture",
  role: "fixture",
  recovery: false,
  restrictedLogin: true,
};
const profileSettings = {
  server_version_num: "170012",
  search_path: "pg_catalog, pg_temp",
  client_encoding: "UTF8",
  TimeZone: "UTC",
  transaction_isolation: "read committed",
  transaction_read_only: "off",
  default_transaction_read_only: "off",
  row_security: "on",
  fsync: "on",
  full_page_writes: "on",
  synchronous_commit: "on",
  lock_timeout: "500ms",
  statement_timeout: "2s",
  idle_in_transaction_session_timeout: "1s",
  transaction_timeout: "5s",
  log_parameter_max_length: "0",
  log_parameter_max_length_on_error: "0",
  log_statement: "none",
  log_duration: "off",
  log_min_duration_statement: "-1",
  log_min_duration_sample: "-1",
  log_transaction_sample_rate: "0",
  log_error_verbosity: "terse",
  log_min_messages: "panic",
  log_min_error_statement: "panic",
  local_preload_libraries: "",
};
const profileValues = { ...profileIdentity, ...profileSettings };
const probe = simpleQuery(
  [
    "SELECT pg_catalog.json_build_array(",
    "  pg_catalog.pg_backend_pid(),",
    "  current_catalog, session_user, current_user,",
    "  pg_catalog.pg_is_in_recovery(),",
    "  (SELECT rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)",
    "   FROM pg_catalog.pg_roles WHERE rolname OPERATOR(pg_catalog.=) current_user),",
    ...Object.keys(profileSettings).map(
      (name) => "  pg_catalog.current_setting('" + name + "', true),",
    ),
    "  pg_catalog.current_setting('plpgsql.print_strict_params', true)",
    ")::pg_catalog.text AS profile",
  ].join("\n"),
);
const authentication = frame("R", int32(0));
const backendKey = frame("K", int32(backendPid), int32(0));
const startupStatuses = Object.entries({
  application_name: "fixture",
  client_encoding: "UTF8",
  DateStyle: "ISO, MDY",
  default_transaction_read_only: "off",
  in_hot_standby: "off",
  integer_datetimes: "on",
  IntervalStyle: "postgres",
  is_superuser: "off",
  scram_iterations: "4096",
  server_encoding: "UTF8",
  server_version: "17.12",
  session_authorization: "fixture",
  standard_conforming_strings: "on",
  TimeZone: "UTC",
}).map(([name, value]) => frame("S", cString(name), cString(value)));
const startupReply = [authentication, ...startupStatuses, backendKey];

function qualification(now = Date.now()): SyntheticGuestQualification {
  return {
    kind: "synthetic",
    target: syntheticGuestTarget,
    transport: "verified-direct-primary-host-and-ca",
    access: "verified-signing-acls-and-rls",
    installedBuild: "verified-build-and-platform",
    diagnostics: "verified-sinks-and-restricted-settings",
    issuedAt: now,
    expiresAt: now + 10_000,
  };
}

function withStrictParams(value: unknown, baseValues = profileValues) {
  return [...Object.values(baseValues), value];
}

function profileReply(
  state: "I" | "T",
  values: unknown = withStrictParams("off"),
) {
  return [
    ...projectedText(JSON.stringify(values), "profile"),
    command("SELECT 1"),
    ready(state),
  ];
}

function checked(
  transport: SyntheticGuestConnection["transport"],
  evidence = qualification(),
): SyntheticGuestConnection {
  return {
    transport,
    startup: "qualified-synthetic",
    role: "qualified-guest-code",
    qualification: evidence,
  };
}

function expectedBind(sql: string, value: object) {
  const bytes = Buffer.isBuffer(value)
    ? value
    : Buffer.from(JSON.stringify(value), "utf8");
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

const startupRequest = startup(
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
);

function startFlow(
  options: {
    compare?: Parameters<typeof createGuestCodeTransaction>[1];
    purpose?: "sign" | "view";
    timeoutMs?: number;
    signal?: AbortSignal;
    evidence?: SyntheticGuestQualification;
    strictParams?: "off" | null;
    fragmentProfiles?: boolean;
  } = {},
) {
  const wire = createSyntheticGuestTransport();
  const { strictParams = "off" } = options;
  const sessionValues = withStrictParams(strictParams);
  const now = Date.now();
  const expected = {
    scope: { ...scope, purpose: options.purpose ?? scope.purpose },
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

  wire.expectWrite(startupRequest);

  let visible = false;
  const done = operation
    .run(checked(wire, options.evidence), options.signal)
    .then((result) => {
      visible = true;
      return result;
    });

  async function replyThen(response: Buffer[], next: Buffer[]) {
    wire.reply(...response);
    wire.expectWrite(...next);
    await setImmediate();
    wire.assertWritten();
  }

  async function replyProfile(state: "I" | "T", next: Buffer[]) {
    const response = profileReply(state, sessionValues);
    if (!options.fragmentProfiles) return replyThen(response, next);

    const bytes = Buffer.concat(response);
    const lastByte = bytes.length - 1;
    for (let offset = 0; offset < lastByte; offset += 7) {
      wire.reply(bytes.subarray(offset, Math.min(offset + 7, lastByte)));
    }
    await setImmediate();
    return replyThen([bytes.subarray(lastByte)], next);
  }

  return {
    wire,
    now,
    compared: () => comparison.mock.calls.length,
    visible: () => visible,
    projection,
    operation,
    done,
    async checkingStartup() {
      await setImmediate();
      await replyThen([...startupReply, ready("I")], [probe]);
    },
    async checkingTransaction() {
      await this.checkingStartup();
      await replyProfile("I", [simpleQuery(begin)]);
      await replyThen([command("BEGIN"), ready("T")], [probe]);
    },
    async preparing() {
      await this.checkingTransaction();
      await replyProfile(
        "T",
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
    async committing(verdict: Verdict = { verdict: "unequal" }) {
      await this.finishing(verdict);
      const outcome =
        verdict.verdict === "equal" ? "session_created" : "metered_denial";
      const reply = selected(project({ operationId, outcome }));
      await replyThen(reply, [simpleQuery("COMMIT")]);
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

describe("private signing session admission", () => {
  const wrongTargets = Object.entries(syntheticGuestTarget).map(
    ([field, value]): [string, object] => [
      "wrong target " + field,
      {
        target: {
          ...syntheticGuestTarget,
          [field]: typeof value === "number" ? value + 1 : "other",
        },
      },
    ],
  );
  const invalidEvidence: [string, object][] = [
    ["missing transport evidence", { transport: undefined }],
    ["missing ACL evidence", { access: undefined }],
    ["missing installed build evidence", { installedBuild: undefined }],
    ["missing diagnostic evidence", { diagnostics: undefined }],
    ["wrong evidence kind", { kind: "production" }],
    ["malformed target", { target: null }],
    ["extra evidence field", { extra: "synthetic" }],
    ["extra target key", { target: { ...syntheticGuestTarget, extra: true } }],
    ["non-numeric time", { issuedAt: "1" }],
    ["fractional time", { issuedAt: 1.5 }],
    ...wrongTargets,
  ];

  it.each(invalidEvidence)("refuses %s", async (_, change) => {
    const evidence = { ...qualification(), ...change };
    await refuseUnqualified(evidence as SyntheticGuestQualification);
  });

  it.each([
    ["expired", -10_000, 0],
    ["future", 5_000, 10_000],
    ["unbounded", 0, 60_001],
    ["invalid time", 0, Number.NaN],
  ] as const)("refuses %s evidence", async (_, from, until) => {
    const now = Date.now();
    await refuseUnqualified({
      ...qualification(now),
      issuedAt: now + from,
      expiresAt: now + until,
    });
  });

  it.each([
    ["missing", [authentication, ...startupStatuses]],
    ["duplicate", [...startupReply, backendKey]],
    [
      "invalid",
      [authentication, ...startupStatuses, frame("K", int32(0), int32(0))],
    ],
  ] as const)("refuses %s startup backend identity", async (_, frames) => {
    const flow = startFlow();
    await setImmediate();
    flow.wire.reply(...frames, ready("I"));
    await redactedResult(flow, { status: "refused" });
    expect(flow.compared()).toBe(0);
  });

  const startupFailures: [string, Buffer[]][] = [
    ["no statuses", [authentication, backendKey]],
    ["before authentication", [...startupStatuses, authentication, backendKey]],
    ["after backend key", [authentication, backendKey, ...startupStatuses]],
    [
      "extra statuses",
      [authentication, ...startupStatuses, ...startupStatuses, backendKey],
    ],
    [
      "missing parameter value",
      [authentication, frame("S", cString("TimeZone")), backendKey],
    ],
    [
      "trailing parameter bytes",
      [
        authentication,
        frame("S", cString("TimeZone"), cString("UTC"), cString("extra")),
        backendKey,
      ],
    ],
    [
      "oversized parameter",
      [
        authentication,
        frame("S", cString("application_name"), cString("A".repeat(512))),
        backendKey,
      ],
    ],
    ["notice", [...startupReply, diagnostic("N", "00000")]],
  ];

  it.each(startupFailures)("refuses startup with %s", async (_, frames) => {
    const flow = startFlow();
    await setImmediate();
    flow.wire.reply(...frames, ready("I"));
    await redactedResult(flow, { status: "refused" });
    expect(flow.compared()).toBe(0);
  });

  it("admits qualified sessions with an unloaded GUC", async () => {
    const flow = startFlow({ strictParams: null });
    await flow.committing();
    flow.wire.reply(command("COMMIT"), ready("I"));
    await redactedResult(flow, {
      status: "committed",
      outcome: "metered_denial",
    });
  });

  it("admits both probes when their wire replies are fragmented", async () => {
    const flow = startFlow({ fragmentProfiles: true });
    await flow.committing();
    flow.wire.reply(command("COMMIT"), ready("I"));
    await redactedResult(flow, {
      status: "committed",
      outcome: "metered_denial",
    });
  });

  describe.each(["I", "T"] as const)("with ReadyForQuery %s", (state) => {
    async function checking(options?: Parameters<typeof startFlow>[0]) {
      const flow = startFlow(options);
      if (state === "I") await flow.checkingStartup();
      else await flow.checkingTransaction();
      return flow;
    }

    async function rejectProfile(flow: Flow, response: Buffer[]) {
      if (state === "T") {
        await rollBack(flow, response);
      } else {
        flow.wire.reply(...response);
        await redactedResult(flow, { status: "refused" });
      }
      expect(flow.compared()).toBe(0);
    }

    it.each(Object.entries(profileValues))(
      "requires the exact %s projection before a private bind",
      async (key, expected) => {
        for (const replacement of [null, changed(expected)]) {
          const flow = await checking();
          const values = withStrictParams("off", {
            ...profileValues,
            [key]: replacement,
          });
          await rejectProfile(flow, profileReply(state, values));
        }
      },
    );

    it.each(["on", "", "OFF", false, 0])(
      "rejects observable strict-parameter status %j before a private bind",
      async (value) => {
        const flow = await checking();
        await rejectProfile(flow, profileReply(state, withStrictParams(value)));
      },
    );

    it("rejects trailing RowDescription bytes across chunks", async () => {
      const flow = await checking();
      const [description, ...rest] = profileReply(state);
      const malformed = frame("T", description.subarray(5), Buffer.from([0]));
      flow.wire.reply(malformed.subarray(0, 19));
      await rejectProfile(flow, [malformed.subarray(19), ...rest]);
    });

    it.each([
      ["source table OID", 18],
      ["source attribute", 20],
      ["type OID", 24],
      ["type size", 26],
      ["type modifier", 30],
      ["format code", 32],
    ] as const)("requires the exact RowDescription %s", async (_, offset) => {
      const flow = await checking();
      const [description, ...rest] = profileReply(state);
      description[offset] ^= 1;
      await rejectProfile(flow, [description, ...rest]);
    });

    it("rejects trailing profile row bytes", async () => {
      const flow = await checking();
      const [description, data, tag, ready] = profileReply(state);
      await rejectProfile(flow, [
        description,
        frame("D", data.subarray(5), Buffer.from([0])),
        tag,
        ready,
      ]);
    });

    it("rejects a field longer than its profile packet", async () => {
      const flow = await checking();
      // Fill a power-of-two parser buffer so a separate DataRow read can
      // return the valid JSON text even with an oversized declared field.
      const text = JSON.stringify(withStrictParams("off")).padEnd(501);
      const [description] = projectedText(text, "profile");
      flow.wire.reply(description);
      flow.wire.reply(
        frame("D", int16(1), int32(text.length + 1), Buffer.from(text)),
      );
      await rejectProfile(flow, [command("SELECT 1"), ready(state)]);
    });

    it.each([
      ["wrong command tag", command("SELECT 2")],
      [
        "trailing command bytes",
        frame("C", cString("SELECT 1"), Buffer.from([0])),
      ],
    ] as const)("rejects %s before a private bind", async (_, tag) => {
      const flow = await checking();
      const [description, data, , readiness] = profileReply(state);
      await rejectProfile(flow, [description, data, tag, readiness]);
    });

    it.each(["wrong state", "trailing bytes"])(
      "rejects ReadyForQuery with %s before a private bind",
      async (malformation) => {
        const flow = await checking();
        const [description, data, tag] = profileReply(state);
        const readiness =
          malformation === "wrong state"
            ? ready(state === "I" ? "T" : "I")
            : frame("Z", Buffer.from([state.charCodeAt(0), 0]));
        flow.wire.reply(description, data, tag, readiness);
        await redactedResult(flow, { status: "refused" });
        expect(flow.compared()).toBe(0);
      },
    );

    it.each([
      "omitted field",
      "extra field",
      "wrong row shape",
      "malformed JSON",
      "wrong column",
      "extra row",
      "no row",
      "notice",
      "setting inaccessible",
    ])("rejects %s without reporting wire data", async (condition) => {
      const flow = await checking();
      const values = withStrictParams("off");
      const projection = profileReply(state);
      const [description, data] = projection;
      let response: Buffer[];
      switch (condition) {
        case "omitted field":
          response = profileReply(state, values.slice(0, -1));
          break;
        case "extra field":
          response = profileReply(state, [...values, "extra"]);
          break;
        case "wrong row shape":
          response = profileReply(state, profileValues);
          break;
        case "malformed JSON":
        case "wrong column":
          response = [
            ...projectedText(
              condition === "malformed JSON" ? "[" : JSON.stringify(values),
              condition === "malformed JSON" ? "profile" : "unexpected",
            ),
            command("SELECT 1"),
            ready(state),
          ];
          break;
        case "extra row":
          response = [
            description,
            data,
            data,
            command("SELECT 2"),
            ready(state),
          ];
          break;
        case "no row":
          response = [description, command("SELECT 0"), ready(state)];
          break;
        case "notice":
          response = [diagnostic("N", "00000"), ...projection];
          break;
        default:
          response = [
            diagnostic("E", "42501"),
            ready(state === "T" ? "E" : "I"),
          ];
      }
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await rejectProfile(flow, response);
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
    });

    it.each(["abort", "timeout", "disconnect"])(
      "closes on profile %s with readiness outstanding",
      async (failure) => {
        const controller = new AbortController();
        const flow = await checking({
          signal: controller.signal,
          timeoutMs: 650,
        });
        flow.wire.reply(...profileReply(state).slice(0, -1));
        if (failure === "abort") controller.abort("Synthetic cause");
        if (failure === "disconnect") flow.wire.destroy();
        await redactedResult(flow, { status: "refused" });
        expect(flow.compared()).toBe(0);
      },
    );
  });

  it("rejects stale evidence before private dispatch", async () => {
    const evidence = qualification();
    const flow = startFlow({ evidence });
    await flow.checkingTransaction();
    const clock = vi.spyOn(Date, "now").mockReturnValue(evidence.expiresAt);
    try {
      await rollBack(flow, profileReply("T"));
      expect(flow.compared()).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });
});

function changed(value: string | number | boolean) {
  if (typeof value === "boolean") return !value;
  if (typeof value === "number") return value + 1;
  return value + " changed";
}

async function refuseUnqualified(evidence: SyntheticGuestQualification) {
  const wire = createSyntheticGuestTransport();
  const compare = vi.fn(() => ({ verdict: "unequal" as const }));
  const now = Date.now();
  const operation = createGuestCodeTransaction(
    {
      scope,
      challengeId,
      keyVersion: 1,
      expiresAt: now + 8_000,
      operationDeadlineAt: now + 6_000,
    },
    compare,
  );
  const result = await operation?.run(checked(wire, evidence));
  expect(result).toEqual({ status: "refused" });
  expect(wire.destroyed).toBe(true);
  expect(compare).not.toHaveBeenCalled();
  wire.assertWritten();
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
    for (const absent of ["startup", "role", "qualification"] as const) {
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
    flow.wire.reply(...startupReply, ready("T"));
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

function verificationInput(purpose: "sign" | "view", correctCode: boolean) {
  const now = Date.now();
  const lockedScope = { ...scope, purpose };
  const origin = "https://guest.example.test";
  const config = {
    companyId: scope.companyId,
    origin,
    proofKeyGeneration: 1,
    credentialKeyVersion: 1,
    loginRole: syntheticGuestTarget.login,
  };
  const credentials = loadGuestCredentials(config.credentialKeyVersion);
  const proofs = loadGuestProofs({
    companyId: config.companyId,
    origin,
    keyGeneration: config.proofKeyGeneration,
  });
  const family = purpose === "sign" ? "signer" : "viewer";
  const start = proofs.issueStart(family, now);
  const { binding, current } = start.durable;
  const invitationExpiresAt = now + 90_000;
  const invitation = credentials.issueInvitation(
    lockedScope,
    invitationExpiresAt,
    now,
  );
  const challenge = {
    scope: lockedScope,
    invitationId: randomUUID(),
    invitationExpiresAt,
    invitationVerifier: invitation.verifier,
    challengeId,
    issuedAt: now + 1,
    expiresAt: now + 10_000,
  };
  const issued = credentials.issueCode(
    {
      scope: lockedScope,
      challengeId,
      invitationVerifier: invitation.verifier,
      expiresAt: challenge.expiresAt,
    },
    challenge.issuedAt,
  );
  const authorityExpiresAt = now + 20_000;
  const entry = proofs.issueCodeEntry(
    binding,
    current,
    challenge,
    authorityExpiresAt,
    challenge.issuedAt,
  );
  const pending: Pending = {
    binding,
    current: entry.durable.current,
    live: {
      scope: lockedScope,
      family,
      authorityExpiresAt,
      sessionExpiresAt: now + 30_000,
      invitationState: "redeemed",
      challengeState: "pending",
      challenge,
      credentialKeyVersion: 1,
      proofKeyGeneration: 1,
      challengeFailures: 0,
      assignmentFailures: 0,
      verificationAllowed: true,
    },
  };
  const browser = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const { flowId } = binding;
  const code = correctCode
    ? issued.code
    : (issued.code.startsWith("0") ? "1" : "0") + issued.code.slice(1);
  const handoff = browser.readGuestCommand(
    {
      method: "POST",
      authority: "guest.example.test",
      path: "/signing/guest/verify",
      redirected: false,
      headers: {
        origin: [origin],
        "content-type": ["application/json"],
        "x-opencharter-csrf": [entry.tab.commands.verify],
        "x-opencharter-guest-tab": [start.tab.proof],
        cookie: ["__Secure-oc-guest-pre-" + flowId + "=" + start.cookie],
      },
      body: Buffer.from(JSON.stringify({ flowId, challengeId, code })),
    },
    now + 1,
  );
  return {
    config,
    handoff,
    pending,
    options: {
      trustedNow: () => Math.max(now + 1, Date.now()),
      requestExpiresAt: challenge.expiresAt,
      signal: new AbortController().signal,
    },
    lockedCode: {
      companyId: scope.companyId,
      invitationId: challenge.invitationId,
      challengeId,
      credentialKeyVersion: 1,
      verifier: issued.verifier,
    },
  };
}

function wireExchange(wire: SyntheticGuestConnection["transport"]) {
  async function send(reply: Buffer[], next: Buffer[]) {
    wire.reply(...reply);
    wire.expectWrite(...next);
    await setImmediate();
    wire.assertWritten();
  }

  return {
    async qualify(pid: number, next: Buffer[]) {
      await setImmediate();
      await send(
        [
          authentication,
          ...startupStatuses,
          frame("K", int32(pid), int32(0)),
          ready("I"),
        ],
        [probe],
      );
      const values = withStrictParams("off", {
        ...profileValues,
        backend: pid,
      });
      await send(profileReply("I", values), [simpleQuery(begin)]);
      await send([command("BEGIN"), ready("T")], [probe]);
      await send(profileReply("T", values), next);
    },
    send,
  };
}

describe("guest verification after an uncertain original commit", () => {
  it.each([
    ["sign", "session_created", "confirmed"],
    ["view", "metered_denial", "confirmed"],
    ["view", "metered_denial", "lost"],
    ["sign", "session_created", "rolled back"],
  ] as const)(
    "keeps the %s response unavailable when %s recovery is %s",
    async (purpose, outcome, recovery) => {
      countComparison.mockClear();
      vi.stubEnv(
        "APP_SIGNING_GUEST_LANDING_KEY",
        Buffer.alloc(32, 1).toString("base64"),
      );
      vi.stubEnv(
        "APP_SIGNING_GUEST_PROOF_KEY",
        Buffer.alloc(32, 2).toString("base64"),
      );
      vi.stubEnv(
        "APP_SIGNING_GUEST_KEY",
        Buffer.alloc(32, 3).toString("base64"),
      );
      const original = createSyntheticGuestTransport();
      const freshPid = backendPid + 1;
      const openRecovery = vi.fn(() => {
        expect(original.destroyed).toBe(true);
        const transport = createSyntheticGuestTransport();
        transport.expectWrite(startupRequest);
        return {
          transport,
          startup: "qualified-synthetic" as const,
          role: "qualified-guest-recovery" as const,
          qualification: {
            ...qualification(),
            companyId: scope.companyId,
            target: syntheticGuestRecoveryTarget,
          },
        };
      });
      const recoverReceipt = vi.fn(
        createSyntheticGuestReceiptRecovery(openRecovery),
      );

      try {
        const input = verificationInput(purpose, outcome === "session_created");
        expect(Boolean(input.handoff)).toBe(true);
        const physical = {
          backendPid,
          loginRole: input.config.loginRole,
          xid: "4294967419",
        };
        function receiptTarget(claim: Claim) {
          return {
            ...scope,
            purpose,
            challengeId,
            command: "verify_code",
            loginRole: physical.loginRole,
            operationId: claim.operationId,
          };
        }
        const admit = vi.fn(async (claim: Claim) => ({
          claim,
          status: "committed",
          retainedSource: "retired",
        }));
        const observeCommitted = vi.fn(async () => undefined);
        const applied: string[] = [];
        const adapter: VerificationAdapter = {
          async readPending() {
            return input.pending;
          },
          admit,
          async runLocked(claim, use, guard) {
            const db = openSyntheticGuestConnection(checked(original));
            if (!db) return;
            const deadline = performance.now() + 2_000;
            const { signal } = guard;
            try {
              if (
                !(await db.start(deadline, signal)) ||
                db.backendPid !== physical.backendPid ||
                (await db.run("begin", deadline, { signal })) !== "BEGIN" ||
                !(await db.admitTransaction(deadline, signal))
              ) {
                return;
              }
              let effect: typeof outcome | undefined;
              await use(physical, {
                async prepare() {
                  const checkedAt = guard.requireLive();
                  return {
                    claim,
                    transaction: physical,
                    continuationId: continuation,
                    checkedAt,
                    finishBefore: checkedAt + 500,
                    pending: input.pending,
                    code: input.lockedCode,
                  };
                },
                async finish(write, beforeSubmit) {
                  beforeSubmit();
                  effect =
                    write.result.verdict === "equal"
                      ? "session_created"
                      : "metered_denial";
                  return {
                    transaction: physical,
                    continuationId: continuation,
                    receipt: { target: receiptTarget(claim), outcome: effect },
                  };
                },
              });
              const tag = await db.run("commit", deadline, {
                signal,
                onDispatch() {
                  if (!effect) throw new Error("Fixture finish missing");
                  guard.beforeCommit();
                  applied.push(effect);
                },
              });
              if (tag === undefined && applied.length === 1) {
                return { status: "commit_unknown" };
              }
            } finally {
              db.close();
            }
          },
          recoverReceipt,
          observeCommitted,
        };

        original.expectWrite(startupRequest);
        const response = respondToGuestVerification(
          input.handoff,
          input.options,
          loadGuestVerificationWorker(input.config, adapter),
        );
        await wireExchange(original).qualify(backendPid, [
          simpleQuery("COMMIT"),
        ]);
        original.reply(command("COMMIT"));
        await setImmediate();
        expect(openRecovery).not.toHaveBeenCalled();
        expect(original.destroyed).toBe(false);
        original.destroy();
        await setImmediate();

        expect(admit).toHaveBeenCalledTimes(1);
        const claim = admit.mock.calls[0][0];
        const target = receiptTarget(claim);
        expect(recoverReceipt).toHaveBeenCalledTimes(1);
        expect(recoverReceipt.mock.calls[0][0]).toEqual({
          target,
          original: physical,
        });
        expect(openRecovery).toHaveBeenCalledTimes(1);
        const wire = openRecovery.mock.results[0].value.transport;
        const exchange = wireExchange(wire);
        const expected = Buffer.from(
          [
            scope.envelopeId,
            scope.reviewRevisionId,
            scope.assignmentId,
            challengeId,
            claim.operationId,
          ]
            .join("")
            .replaceAll("-", ""),
          "hex",
        );
        const statement =
          purpose === "sign"
            ? "SELECT signing_receipt_recovery.recover_sign($1::bytea) AS outcome"
            : "SELECT signing_receipt_recovery.recover_view($1::bytea) AS outcome";
        await exchange.qualify(freshPid, expectedBind(statement, expected));
        await exchange.send(selected(projectedText(outcome, "outcome")), [
          simpleQuery("COMMIT"),
        ]);
        if (recovery === "lost") {
          wire.reply(command("COMMIT"));
          await setImmediate();
          wire.destroy();
        } else {
          wire.reply(
            command(recovery === "confirmed" ? "COMMIT" : "ROLLBACK"),
            ready("I"),
          );
        }
        const result = await response;
        expect(result.status).toBe(400);
        expect(result.headers.getSetCookie()).toHaveLength(0);
        const body = await result.text();
        expect(body === '{"error":"Unable to continue."}').toBe(true);
        expect(await recoverReceipt.mock.results[0].value).toEqual(
          recovery === "confirmed"
            ? {
                source: "recovery",
                target,
                backendPid: freshPid,
                commandTag: "COMMIT",
                readyStatus: "I",
                outcome,
              }
            : undefined,
        );
        wire.assertWritten();
        expect(wire.destroyed).toBe(true);
        expect(observeCommitted).not.toHaveBeenCalled();
        expect(countComparison).toHaveBeenCalledTimes(1);
        expect(applied).toEqual([outcome]);
      } finally {
        original.destroy();
        vi.unstubAllEnvs();
      }
    },
  );
});
