// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectPendingCookie } from "../../../../packages/signing/src/guest-browser/pending-cookie.ts";
import { loadGuestProofs } from "../../../../packages/signing/src/guest-proofs/worker.ts";
import { respondToGuestStart } from "../../../../packages/signing/src/guest-start/response.ts";
import { loadGuestStartWorker } from "../../../../packages/signing/src/guest-start/worker.ts";
import { createSyntheticGuestStartCommitAdapter } from "./guest-start-transaction.ts";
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
  type SyntheticGuestStartConnection,
} from "./signing-pg-transaction.ts";
import {
  signingSessionProbe,
  syntheticGuestStartTarget,
} from "./signing-session-profile.ts";

type Adapter = Parameters<typeof loadGuestStartWorker>[2];
type Creation = Parameters<Adapter>[0];
type Tab = ReturnType<ReturnType<typeof loadGuestProofs>["issueStart"]>["tab"];

const statement =
  "SELECT opencharter_private.create_signing_guest_start_frame($1::bytea) AS outcome";
const companyId = "d1800000-0000-4000-8000-000000000001";
const longOrigin =
  "https://" + ("a".repeat(62) + ".").repeat(7) + "a".repeat(63);
const backendPid = 4321;
const profile = [
  backendPid,
  "fixture",
  "fixture",
  "fixture",
  false,
  true,
  "170012",
  "pg_catalog, pg_temp",
  "UTF8",
  "UTC",
  "read committed",
  "off",
  "off",
  "on",
  "on",
  "on",
  "on",
  "500ms",
  "2s",
  "1s",
  "5s",
  "0",
  "0",
  "none",
  "off",
  "-1",
  "-1",
  "0",
  "terse",
  "panic",
  "panic",
  "",
  "off",
];

function profileReply(state: "I" | "T", values = profile) {
  return [
    ...projectedText(JSON.stringify(values), "profile"),
    command("SELECT 1"),
    ready(state),
  ];
}

function readTab(body: string): Tab {
  try {
    return JSON.parse(body);
  } catch {
    throw new Error("Invalid synthetic guest start response");
  }
}

function selected(fields = projectedText("created", "outcome")) {
  return [frame("1"), frame("2"), ...fields, command("SELECT 1"), ready("T")];
}

function exactStartBind(input: Creation) {
  const { companyId, origin, family, flowId, keyGeneration, durable } = input;
  const { binding, current } = durable;
  const { context } = current;
  const bytes = Buffer.from(
    [
      "oc-guest-start-v1",
      companyId,
      origin,
      family,
      flowId,
      keyGeneration,
      binding.companyId,
      binding.origin,
      binding.family,
      binding.flowId,
      binding.keyGeneration,
      binding.bindingGeneration,
      binding.startedAt,
      binding.expiresAt,
      binding.cookieVerifier,
      binding.tabVerifier,
      context.stage,
      context.flowId,
      context.generation,
      context.issuedAt,
      context.expiresAt,
      current.redeem,
      current.continue,
      current.logout,
    ].join("\n"),
    "utf8",
  );
  expect(bytes.includes(input.operationId)).toBe(false);
  try {
    return {
      size: bytes.length,
      frames: [
        frame("P", cString(""), cString(statement), int16(0)),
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
      ],
    };
  } finally {
    bytes.fill(0);
  }
}

function startFlow(
  options: {
    family?: "signer" | "viewer";
    maximum?: boolean;
    wrongWorkload?: boolean;
  } = {},
) {
  const now = Date.now();
  const family = options.family ?? "signer";
  const settings = {
    companyId,
    origin: options.maximum ? longOrigin : "https://start.example.test:8443",
    keyGeneration: options.maximum ? 4_294_967_295 : 2,
  };
  const wire = createSyntheticGuestTransport();
  const expiresAt = now + 10_000;
  const supplied: SyntheticGuestStartConnection = {
    transport: wire,
    startup: "qualified-synthetic",
    role: "qualified-guest-start",
    qualification: {
      kind: "synthetic",
      target: syntheticGuestStartTarget,
      transport: "verified-direct-primary-host-and-ca",
      access: "verified-signing-acls-and-rls",
      installedBuild: "verified-build-and-platform",
      diagnostics: "verified-sinks-and-restricted-settings",
      issuedAt: now,
      expiresAt,
    },
  };
  if (options.wrongWorkload) {
    Object.defineProperty(supplied.qualification, "target", {
      value: { ...syntheticGuestStartTarget, workload: "guest-code" },
    });
  } else {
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
  }

  const adapter = createSyntheticGuestStartCommitAdapter(supplied);
  let creation: Creation | undefined;
  let confirmation: unknown;
  let visible = false;
  let workerAbort: (() => void) | undefined;
  let workerComplete: (() => Promise<unknown>) | undefined;
  const begin = loadGuestStartWorker(
    settings,
    () => now,
    async (input, signal) => {
      creation = input;
      confirmation = await adapter(input, signal);
      return confirmation;
    },
  );
  const response = respondToGuestStart(
    { family, origin: settings.origin, command: "start" },
    () => now,
    async (request) => {
      const pending = begin(request);
      workerAbort = pending?.abort;
      workerComplete = pending?.complete;
      return pending?.complete();
    },
  ).then((response) => {
    visible = true;
    return response;
  });

  async function replyThen(reply: readonly Buffer[], next: Buffer[]) {
    wire.reply(...reply);
    wire.expectWrite(...next);
    await setImmediate();
    wire.assertWritten();
  }

  async function checkingIdle() {
    await setImmediate();
    await replyThen(
      [
        frame("R", int32(0)),
        frame("S", cString("client_encoding"), cString("UTF8")),
        frame("K", int32(backendPid), int32(0)),
        ready("I"),
      ],
      [simpleQuery(signingSessionProbe)],
    );
  }

  async function checkingTransaction() {
    await checkingIdle();
    await replyThen(profileReply("I"), [
      simpleQuery("BEGIN ISOLATION LEVEL READ COMMITTED"),
    ]);
    await replyThen([command("BEGIN"), ready("T")], [
      simpleQuery(signingSessionProbe),
    ]);
  }

  async function binding() {
    await checkingTransaction();
    if (!creation) throw new Error("Missing fixture creation");
    const bind = exactStartBind(creation);
    try {
      await replyThen(profileReply("T"), bind.frames);
    } finally {
      for (const bytes of bind.frames) bytes.fill(0);
    }
    return bind.size;
  }

  async function committing() {
    await binding();
    await replyThen(selected(), [simpleQuery("COMMIT")]);
  }

  async function rollingBack(reply: readonly Buffer[]) {
    await replyThen(reply, [simpleQuery("ROLLBACK")]);
    wire.reply(command("ROLLBACK"), ready("I"));
  }

  return {
    settings,
    now,
    expiresAt,
    wire,
    response,
    visible: () => visible,
    abort: () => workerAbort?.(),
    completeAgain: () => workerComplete?.(),
    confirmation: () => confirmation,
    creation: () => {
      if (!creation) throw new Error("Missing fixture creation");
      return creation;
    },
    retry: () => creation && adapter(creation, new AbortController().signal),
    checkingIdle,
    checkingTransaction,
    binding,
    committing,
    rollingBack,
  };
}

async function expectUnavailable(
  flow: ReturnType<typeof startFlow>,
  unknown = false,
) {
  const response = await flow.response;
  expect(response.status).toBe(400);
  expect(response.headers.has("set-cookie")).toBe(false);
  expect((await response.text()) === '{"error":"Unable to continue."}').toBe(
    true,
  );
  expect(flow.wire.destroyed).toBe(true);
  flow.wire.assertWritten();
  expect(
    isDeepStrictEqual(
      flow.confirmation(),
      unknown ? { outcome: "commit_unknown" } : undefined,
    ),
  ).toBe(true);
  expect(Boolean(await flow.retry())).toBe(false);
}

beforeEach(() => {
  vi.stubEnv("APP_SIGNING_GUEST_PROOF_KEY", randomBytes(32).toString("base64"));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("checked PostgreSQL guest start", () => {
  it.each(["signer", "viewer"] as const)(
    "releases one exact %s creation only after COMMIT and idle readiness",
    async (family) => {
      const maximum = family === "viewer";
      if (maximum) {
        vi.spyOn(Date, "now").mockReturnValue(
          Number.MAX_SAFE_INTEGER - 900_000,
        );
      }
      const flow = startFlow({ family, maximum });
      const size = await flow.binding();
      expect(size === 1_563).toBe(maximum);

      const selection = selected();
      flow.wire.reply(...selection.slice(0, -1));
      await setImmediate();
      expect(flow.visible()).toBe(false);
      flow.wire.assertWritten();
      flow.wire.expectWrite(simpleQuery("COMMIT"));
      flow.wire.reply(ready("T"));
      await setImmediate();
      flow.wire.assertWritten();

      flow.wire.reply(command("COMMIT"));
      await setImmediate();
      expect(flow.visible()).toBe(false);
      expect(flow.confirmation() === undefined).toBe(true);
      flow.wire.reply(ready("I"));

      const response = await flow.response;
      expect(response.status).toBe(200);
      expect(flow.wire.destroyed).toBe(true);
      const issued = flow.creation();
      expect(
        isDeepStrictEqual(flow.confirmation(), {
          operationId: issued.operationId,
          flowId: issued.flowId,
          creation: "create_signing_guest_start",
          outcome: "committed",
        }),
      ).toBe(true);
      expect(Boolean(await flow.completeAgain())).toBe(false);
      expect(Boolean(await flow.retry())).toBe(false);

      const body = await response.text();
      const tab = readTab(body);
      const cookies = response.headers.getSetCookie();
      expect(cookies.length).toBe(1);
      const cookie = selectPendingCookie(
        [cookies[0].split("; ")[0]],
        tab.flowId,
      );
      const { binding, current } = issued.durable;
      expect(tab.flowId === binding.flowId && binding.family === family).toBe(
        true,
      );
      expect(
        loadGuestProofs(flow.settings).verifyCurrent(
          binding,
          current,
          {
            origin: flow.settings.origin,
            flowId: tab.flowId,
            challengeId: null,
            cookie: cookie?.cookie,
            tab: tab.proof,
            proof: tab.commands.redeem,
          },
          "redeem",
          { expiresAt: binding.expiresAt, challenge: null },
          flow.now,
        ),
      ).toBe(true);
      for (const value of [
        issued.operationId,
        binding.cookieVerifier,
        binding.tabVerifier,
        current.redeem,
        current.continue,
        current.logout,
      ]) {
        expect((body + cookies[0]).includes(value)).toBe(false);
      }
    },
  );

  it("refuses guest-code qualification before startup", async () => {
    await expectUnavailable(startFlow({ wrongWorkload: true }));
  });

  it("rejects a different backend on the idle probe", async () => {
    const flow = startFlow();
    await flow.checkingIdle();
    const values = [backendPid + 1, ...profile.slice(1)];
    flow.wire.reply(...profileReply("I", values));
    await expectUnavailable(flow);
  });

  it.each(["altered role", "stale evidence", "wrong backend"] as const)(
    "sends no private bind after an in-transaction probe with %s",
    async (failure) => {
      const flow = startFlow();
      await flow.checkingTransaction();
      const values = profile.slice();
      if (failure === "altered role") values[3] = "other";
      if (failure === "wrong backend") values[0] = backendPid + 1;
      if (failure === "stale evidence") {
        vi.spyOn(Date, "now").mockReturnValue(flow.expiresAt);
      }
      await flow.rollingBack(profileReply("T", values));
      await expectUnavailable(flow);
    },
  );

  const malformedStatements = [
    ["wrong fixed value", selected(projectedText("created ", "outcome"))],
    ["wrong column", selected(projectedText("created"))],
    [
      "unexpected row",
      selected([
        ...projectedText("created", "outcome"),
        projectedText("created", "outcome")[1],
      ]),
    ],
    ["parse payload", [frame("1", Buffer.from([0])), ...selected().slice(1)]],
    [
      "changed backend",
      [frame("K", int32(backendPid + 1), int32(0)), ...selected()],
    ],
    ["notice", [diagnostic("N", "00000"), ...selected()]],
    ["database denial", [diagnostic("E", "23514"), ready("E")]],
  ] as const;

  it.each(malformedStatements)(
    "rolls back and withholds the response on a statement reply with %s",
    async (_, reply) => {
      const flow = startFlow();
      await flow.binding();
      await flow.rollingBack(reply);
      await expectUnavailable(flow);
    },
  );

  it("abandons the transaction on a precommit disconnect", async () => {
    const flow = startFlow();
    await flow.binding();
    flow.wire.destroy();
    await expectUnavailable(flow);
  });

  it("abandons an in-flight statement on cancellation", async () => {
    const flow = startFlow();
    await flow.binding();
    flow.abort();
    await expectUnavailable(flow);
  });

  it("rolls back a synchronized start cancelled before COMMIT", async () => {
    const flow = startFlow();
    await flow.binding();
    flow.wire.expectWrite(simpleQuery("ROLLBACK"));
    flow.wire.reply(...selected());
    flow.abort();
    await setImmediate();
    flow.wire.assertWritten();
    flow.wire.reply(command("ROLLBACK"), ready("I"));
    await expectUnavailable(flow);
  });

  it("recognizes ROLLBACK returned by COMMIT", async () => {
    const flow = startFlow();
    await flow.committing();
    flow.wire.reply(command("ROLLBACK"), ready("I"));
    await expectUnavailable(flow);
  });

  const unconfirmedCommits = [
    ["wrong state", [command("COMMIT"), ready("T")]],
    ["duplicate command", [command("COMMIT"), command("COMMIT"), ready("I")]],
    ["normalized tag", [command("COMMIT 1"), ready("I")]],
    [
      "extra packet",
      [command("COMMIT"), ready("I"), diagnostic("N", "00000")],
    ],
  ] as const;

  it.each(unconfirmedCommits)(
    "classifies a commit with %s as unknown",
    async (_, reply) => {
      const flow = startFlow();
      await flow.committing();
      flow.wire.reply(...reply);
      await expectUnavailable(flow, true);
    },
  );

  it.each(["disconnect", "cancellation", "deadline"] as const)(
    "withholds the response after a commit tag followed by %s",
    async (failure) => {
      const flow = startFlow();
      await flow.committing();
      flow.wire.reply(command("COMMIT"));
      await setImmediate();
      expect(flow.visible()).toBe(false);
      if (failure === "disconnect") flow.wire.destroy();
      if (failure === "cancellation") {
        flow.wire.reply(ready("I"));
        flow.abort();
      }
      if (failure === "deadline") {
        vi.spyOn(performance, "now").mockReturnValue(performance.now() + 2_001);
        flow.wire.reply(ready("I"));
      }
      await expectUnavailable(flow, true);
    },
  );

  it("retains commit uncertainty after a teardown error", async () => {
    const flow = startFlow();
    await flow.committing();
    const destroy = PgFixture.prototype.destroy;
    const teardown = vi
      .spyOn(PgFixture.prototype, "destroy")
      .mockImplementationOnce(function (this: PgFixture) {
        destroy.call(this);
        throw new Error("Synthetic teardown cause");
      });
    flow.wire.reply(command("COMMIT"));
    flow.abort();
    await expectUnavailable(flow, true);
    expect(teardown.mock.calls.length > 0).toBe(true);
  });
});
